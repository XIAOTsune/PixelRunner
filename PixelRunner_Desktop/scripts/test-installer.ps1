$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
. ([ScriptBlock]::Create((Get-Content -LiteralPath (Join-Path $projectRoot 'installer/operations.ps1') -Raw -Encoding UTF8)))
$testRoot = Join-Path $projectRoot ('.build/installer-test-' + [Guid]::NewGuid().ToString('N'))
try {
$payload = Join-Path $testRoot 'payload'
$plugins = Join-Path $testRoot 'Photoshop/Plug-ins'
$privateData = Join-Path $testRoot 'AppData/PixelRunnerDesktop/data.v1.dat'
$checksums = Join-Path $testRoot 'checksums.json'
foreach ($directory in @($payload,(Join-Path $payload 'win/x64'),(Join-Path $payload 'dist'),(Split-Path -Parent $privateData),(Join-Path $plugins 'AnotherPlugin'))) { New-Item -ItemType Directory -Path $directory -Force | Out-Null }
$manifestVersion = (Get-Content -LiteralPath (Join-Path $projectRoot 'plugin/manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
@{ id = 'com.tsune.pixelrunner.desktop.hybrid'; version = $manifestVersion } | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $payload 'manifest.json') -Encoding UTF8
foreach ($filename in @('win/x64/pixelrunner-window.uxpaddon','win/x64/PixelRunnerNetworkHelper.exe','win/x64/WebView2Loader.dll','dist/host.bundle.js','app.html')) { Set-Content -LiteralPath (Join-Path $payload $filename) -Value 'installer-test-v1' -Encoding UTF8 }
Set-Content -LiteralPath $privateData -Value 'private-test-data-stays-outside-plugin' -Encoding UTF8
$otherPlugin = Join-Path $plugins 'AnotherPlugin/keep.txt'
Set-Content -LiteralPath $otherPlugin -Value 'do-not-change' -Encoding UTF8
$privateHash = (Get-DesktopFileHash -LiteralPath $privateData).Hash
function Update-TestChecksums {
  $hashes = @{}
  foreach ($file in Get-ChildItem -LiteralPath $payload -File -Recurse) { $hashes[$file.FullName.Substring($payload.Length + 1)] = (Get-DesktopFileHash -LiteralPath $file.FullName).Hash }
  $hashes | ConvertTo-Json | Set-Content -LiteralPath $checksums -Encoding UTF8
}
Update-TestChecksums
Install-DesktopPayload $payload $checksums $plugins
$installed = Join-Path $plugins 'PixelRunner_Desktop/app.html'
if ((Get-Content -LiteralPath $installed -Raw) -notmatch 'v1') { throw 'Initial install failed' }
Set-Content -LiteralPath (Join-Path $payload 'app.html') -Value 'installer-test-v2' -Encoding UTF8
Update-TestChecksums
Install-DesktopPayload $payload $checksums $plugins
if ((Get-Content -LiteralPath $installed -Raw) -notmatch 'v2') { throw 'Upgrade failed' }
Set-Content -LiteralPath (Join-Path $payload 'app.html') -Value 'tampered-payload' -Encoding UTF8
$rejected = $false
try { Install-DesktopPayload $payload $checksums $plugins } catch { $rejected = $true }
if (!$rejected -or (Get-Content -LiteralPath $installed -Raw) -notmatch 'v2') { throw 'Failed update changed the installed version' }
Uninstall-DesktopPayload $plugins
if (Test-Path -LiteralPath (Join-Path $plugins 'PixelRunner_Desktop')) { throw 'Uninstall failed' }
if ((Get-DesktopFileHash -LiteralPath $privateData).Hash -ne $privateHash -or !(Test-Path -LiteralPath $otherPlugin)) { throw 'User data or another plugin changed' }
Update-TestChecksums
Install-DesktopPayload $payload $checksums $plugins
if ((Get-DesktopFileHash -LiteralPath $privateData).Hash -ne $privateHash) { throw 'Reinstall changed private data' }
Write-Output 'Installer: install, upgrade, rejected corrupt update, uninstall and reinstall preserve user data and other plugins.'
} finally {
  if (Test-Path -LiteralPath $testRoot) {
    $base = (Resolve-Path -LiteralPath (Join-Path $projectRoot '.build')).Path
    $target = (Resolve-Path -LiteralPath $testRoot).Path
    if ((Split-Path $target -Parent) -ne $base -or (Split-Path $target -Leaf) -notmatch '^installer-test-[a-f0-9]{32}$' -or
        ((Get-Item -LiteralPath $base).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        ((Get-Item -LiteralPath $target).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-ChildItem -LiteralPath $target -Recurse -Force -Attributes ReparsePoint)) { throw 'Unsafe installer fixture path' }
    Remove-Item -LiteralPath $target -Recurse -Force
  }
}
