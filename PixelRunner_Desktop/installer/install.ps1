[CmdletBinding()]
param([string]$PhotoshopPath, [switch]$Uninstall)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$componentName = 'PixelRunner_Desktop'
$pluginId = 'com.tsune.pixelrunner.desktop.hybrid'
$payload = Join-Path $PSScriptRoot 'plugin'

function Show-Message([string]$Text, [string]$Title = '像素起子桌面版') {
  [System.Windows.Forms.MessageBox]::Show($Text, $Title, 'OK', 'Information') | Out-Null
}
function Get-PhotoshopPaths {
  $candidates = @()
  foreach ($registryRoot in @('HKLM:\SOFTWARE\Adobe\Photoshop','HKLM:\SOFTWARE\WOW6432Node\Adobe\Photoshop')) {
    if (Test-Path -LiteralPath $registryRoot) {
      foreach ($item in Get-ChildItem -LiteralPath $registryRoot) {
        $properties = Get-ItemProperty -LiteralPath $item.PSPath
        foreach ($name in @('ApplicationPath','InstallPath','Path')) { if ($properties.$name) { $candidates += [string]$properties.$name } }
      }
    }
  }
  foreach ($programRoot in @($env:ProgramFiles,$env:ProgramW6432) | Select-Object -Unique) {
    $adobeRoot = Join-Path $programRoot 'Adobe'
    if (Test-Path -LiteralPath $adobeRoot) { $candidates += Get-ChildItem -LiteralPath $adobeRoot -Directory | Where-Object { $_.Name -like 'Adobe Photoshop*' } | Select-Object -ExpandProperty FullName }
  }
  return @($candidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'Photoshop.exe')) } | Sort-Object -Unique)
}
function Select-Photoshop([string[]]$Paths) {
  $form = New-Object System.Windows.Forms.Form
  $form.Text = '像素起子 - 选择 Photoshop'
  $form.StartPosition = 'CenterScreen'
  $form.ClientSize = New-Object Drawing.Size(670,280)
  $form.FormBorderStyle = 'FixedDialog'; $form.MaximizeBox = $false
  $label = New-Object Windows.Forms.Label
  $label.Text = '选择要使用的 Photoshop（需要 26.0 或以上），然后点击安装。'
  $label.SetBounds(18,18,630,24); $form.Controls.Add($label)
  $list = New-Object Windows.Forms.ListBox
  $list.SetBounds(18,52,632,154); foreach ($path in $Paths) { [void]$list.Items.Add($path) }
  if ($list.Items.Count) { $list.SelectedIndex = 0 }; $form.Controls.Add($list)
  $browse = New-Object Windows.Forms.Button
  $browse.Text = '手动选择 PS'; $browse.SetBounds(18,226,120,32)
  $browse.Add_Click({
    $picker = New-Object Windows.Forms.OpenFileDialog
    $picker.Title = '选择 Photoshop.exe'; $picker.Filter = 'Photoshop|Photoshop.exe'
    if ($picker.ShowDialog() -eq 'OK') { $directory = Split-Path -Parent $picker.FileName; if (!$list.Items.Contains($directory)) { [void]$list.Items.Add($directory) }; $list.SelectedItem = $directory }
  }); $form.Controls.Add($browse)
  $ok = New-Object Windows.Forms.Button
  $ok.Text = $(if ($Uninstall) { '卸载' } else { '安装到这里' }); $ok.SetBounds(510,226,140,32)
  $ok.Add_Click({ if ($list.SelectedItem) { $form.DialogResult = 'OK'; $form.Close() } }); $form.Controls.Add($ok)
  $form.AcceptButton = $ok
  if ($form.ShowDialog() -ne 'OK') { return $null }
  return [string]$list.SelectedItem
}
function Assert-OwnComponent([string]$Directory) {
  $manifest = Join-Path $Directory 'manifest.json'
  if (!(Test-Path -LiteralPath $manifest)) { throw '目标目录存在，但不属于像素起子桌面版，已停止操作。' }
  if ((Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).id -ne $pluginId) { throw '目标目录插件 ID 不匹配，已停止操作。' }
}
function Assert-Child([string]$Directory,[string]$Parent) {
  $absolute = [IO.Path]::GetFullPath($Directory)
  if ([IO.Path]::GetDirectoryName($absolute) -ne [IO.Path]::GetFullPath($Parent)) { throw '安装路径校验失败。' }
}

try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
    if ($PhotoshopPath) { $arguments += ' -PhotoshopPath "' + $PhotoshopPath.Replace('"','') + '"' }
    if ($Uninstall) { $arguments += ' -Uninstall' }
    Start-Process -FilePath powershell.exe -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait | Out-Null
    exit
  }
  if (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) { Show-Message '请先保存图片并关闭 Photoshop，然后重新运行安装程序。'; exit }
  if (!$PhotoshopPath) { $PhotoshopPath = Select-Photoshop (Get-PhotoshopPaths) }
  if (!$PhotoshopPath) { exit }
  $photoshopExe = Join-Path $PhotoshopPath 'Photoshop.exe'
  if (!(Test-Path -LiteralPath $photoshopExe)) { throw '所选文件夹中没有 Photoshop.exe。' }
  $PhotoshopPath = (Resolve-Path -LiteralPath $PhotoshopPath).Path
  if ((Get-Item -LiteralPath $photoshopExe).VersionInfo.FileMajorPart -lt 26) { throw '此版本需要 Photoshop 26.0 或以上。' }
  $pluginsRoot = Join-Path $PhotoshopPath 'Plug-ins'
  $target = Join-Path $pluginsRoot $componentName
  Assert-Child $target $pluginsRoot
  if ($Uninstall) {
    if (Test-Path -LiteralPath $target) { Assert-OwnComponent $target; Remove-Item -LiteralPath $target -Recurse -Force }
    Show-Message '像素起子桌面版已卸载。用户设置和生成图片未删除。'; exit
  }
  $manifestPath = Join-Path $payload 'manifest.json'
  if (!(Test-Path -LiteralPath $manifestPath)) { throw '安装文件不完整。请完整解压安装包，不要单独移动安装程序。' }
  if ((Get-Content -LiteralPath $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json).id -ne $pluginId) { throw '安装包插件 ID 不匹配。' }
  foreach ($required in @('win/x64/pixelrunner-window.uxpaddon','win/x64/WebView2Loader.dll','dist/host.bundle.js','app.html')) { if (!(Test-Path -LiteralPath (Join-Path $payload $required))) { throw ('缺少安装文件：' + $required) } }
  New-Item -ItemType Directory -Path $pluginsRoot -Force | Out-Null
  $staging = Join-Path $pluginsRoot ($componentName + '.staging-' + [Guid]::NewGuid().ToString('N'))
  $backup = Join-Path $pluginsRoot ($componentName + '.backup-' + [Guid]::NewGuid().ToString('N'))
  Assert-Child $staging $pluginsRoot; Assert-Child $backup $pluginsRoot
  New-Item -ItemType Directory -Path $staging | Out-Null
  try {
    Get-ChildItem -LiteralPath $payload -Force | ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination $staging -Recurse -Force }
    $expected = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'checksums.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    foreach ($entry in $expected.PSObject.Properties) {
      $filename = [IO.Path]::GetFullPath((Join-Path $staging $entry.Name))
      if (!$filename.StartsWith($staging + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw '安装包校验路径无效。' }
      if ((Get-FileHash -LiteralPath $filename -Algorithm SHA256).Hash.ToLowerInvariant() -ne $entry.Value) { throw ('安装文件校验失败：' + $entry.Name) }
    }
    if (Test-Path -LiteralPath $target) { Assert-OwnComponent $target; Move-Item -LiteralPath $target -Destination $backup }
    try { Move-Item -LiteralPath $staging -Destination $target }
    catch { if (Test-Path -LiteralPath $backup) { Move-Item -LiteralPath $backup -Destination $target }; throw }
    if (Test-Path -LiteralPath $backup) { Assert-OwnComponent $backup; Remove-Item -LiteralPath $backup -Recurse -Force }
  } finally { if (Test-Path -LiteralPath $staging) { Assert-Child $staging $pluginsRoot; Remove-Item -LiteralPath $staging -Recurse -Force } }
  Show-Message '安装完成！重新打开 Photoshop，在「增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台」打开。无需选择连接文件夹。'
} catch {
  [System.Windows.Forms.MessageBox]::Show($_.Exception.Message,'像素起子安装失败','OK','Error') | Out-Null
  exit 1
}
