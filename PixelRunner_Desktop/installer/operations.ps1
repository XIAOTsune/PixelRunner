function Get-DesktopFileHash([string]$LiteralPath,[string]$Algorithm = 'SHA256') {
  $stream = [IO.File]::OpenRead($LiteralPath)
  $sha = [Security.Cryptography.SHA256]::Create()
  try { return [PSCustomObject]@{ Hash = ([BitConverter]::ToString($sha.ComputeHash($stream))).Replace('-','').ToLowerInvariant() } }
  finally { $sha.Dispose(); $stream.Dispose() }
}
function Assert-DesktopChild([string]$Directory,[string]$Parent) {
  $absolute = [IO.Path]::GetFullPath($Directory)
  if ([IO.Path]::GetDirectoryName($absolute) -ne [IO.Path]::GetFullPath($Parent)) { throw '安装路径校验失败。' }
}
function Assert-DesktopComponent([string]$Directory) {
  $manifest = Join-Path $Directory 'manifest.json'
  if (!(Test-Path -LiteralPath $manifest)) { throw '目标目录存在，但不属于像素起子桌面版，已停止操作。' }
  if ((Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).id -ne 'com.tsune.pixelrunner.desktop.hybrid') { throw '目标目录插件 ID 不匹配，已停止操作。' }
  $entries = @(Get-Item -LiteralPath $Directory -Force) + @(Get-ChildItem -LiteralPath $Directory -Force -Recurse)
  $links = $entries | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }
  if ($links) { throw '插件目录包含链接，已停止操作以保护其他文件。' }
}
function Install-DesktopPayload([string]$Payload,[string]$ChecksumFile,[string]$PluginsRoot) {
  Assert-DesktopComponent $Payload
  foreach ($required in @('win/x64/pixelrunner-window.uxpaddon','win/x64/PixelRunnerNetworkHelper.exe','win/x64/WebView2Loader.dll','dist/host.bundle.js','app.html')) { if (!(Test-Path -LiteralPath (Join-Path $Payload $required))) { throw ('缺少安装文件：' + $required) } }
  $target = Join-Path $PluginsRoot 'PixelRunner_Desktop'
  $staging = Join-Path $PluginsRoot ('PixelRunner_Desktop.staging-' + [Guid]::NewGuid().ToString('N'))
  $backup = Join-Path $PluginsRoot ('PixelRunner_Desktop.backup-' + [Guid]::NewGuid().ToString('N'))
  Assert-DesktopChild $target $PluginsRoot; Assert-DesktopChild $staging $PluginsRoot; Assert-DesktopChild $backup $PluginsRoot
  if (Test-Path -LiteralPath $target) { Assert-DesktopComponent $target }
  New-Item -ItemType Directory -Path $PluginsRoot -Force | Out-Null
  New-Item -ItemType Directory -Path $staging | Out-Null
  try {
    Get-ChildItem -LiteralPath $Payload -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $staging -Recurse -Force }
    $expected = Get-Content -LiteralPath $ChecksumFile -Raw -Encoding UTF8 | ConvertFrom-Json
    if (@($expected.PSObject.Properties).Count -ne @(Get-ChildItem -LiteralPath $staging -File -Recurse).Count) { throw '安装文件数量校验失败。' }
    foreach ($entry in $expected.PSObject.Properties) {
      $filename = [IO.Path]::GetFullPath((Join-Path $staging $entry.Name))
      if (!$filename.StartsWith($staging + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw '安装包校验路径无效。' }
      if ((Get-DesktopFileHash -LiteralPath $filename).Hash -ne $entry.Value) { throw ('安装文件校验失败：' + $entry.Name) }
    }
    if (Test-Path -LiteralPath $target) { Move-Item -LiteralPath $target -Destination $backup }
    try { Move-Item -LiteralPath $staging -Destination $target }
    catch { if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination $target }; throw }
    if (Test-Path -LiteralPath $backup) { Assert-DesktopComponent $backup; Assert-DesktopChild $backup $PluginsRoot; Remove-Item -LiteralPath $backup -Recurse -Force }
  } finally {
    if (Test-Path -LiteralPath $staging) { Assert-DesktopChild $staging $PluginsRoot; Remove-Item -LiteralPath $staging -Recurse -Force }
  }
}
function Uninstall-DesktopPayload([string]$PluginsRoot) {
  $target = Join-Path $PluginsRoot 'PixelRunner_Desktop'
  Assert-DesktopChild $target $PluginsRoot
  if (Test-Path -LiteralPath $target) { Assert-DesktopComponent $target; Remove-Item -LiteralPath $target -Recurse -Force }
}
