[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $projectRoot '.tools'
New-Item -ItemType Directory -Path $toolsRoot -Force | Out-Null

function Get-VerifiedArchive([string]$Uri, [string]$Destination, [string]$Sha256) {
  if (!(Test-Path -LiteralPath $Destination)) {
    Write-Host ('Downloading ' + $Uri)
    Invoke-WebRequest -Uri $Uri -OutFile $Destination -UseBasicParsing -TimeoutSec 300
  }
  if ($Sha256 -and (Get-FileHash -LiteralPath $Destination -Algorithm SHA256).Hash.ToLowerInvariant() -ne $Sha256) {
    throw ('Archive checksum mismatch: ' + $Destination)
  }
}

$zigCompiler = Join-Path $projectRoot 'node_modules/@zigc/win32-x64/bin/zig.exe'
if (!(Test-Path -LiteralPath $zigCompiler)) { throw 'Run npm install first to acquire the project-local Zig compiler.' }

$webviewVersion = '1.0.4370.26'
$webviewArchive = Join-Path $toolsRoot ('webview2-' + $webviewVersion + '.zip')
Get-VerifiedArchive ('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + $webviewVersion + '/microsoft.web.webview2.' + $webviewVersion + '.nupkg') $webviewArchive ''
$webviewRoot = Join-Path $toolsRoot 'webview2'
if (!(Test-Path -LiteralPath (Join-Path $webviewRoot 'build/native/include/WebView2.h'))) { Expand-Archive -LiteralPath $webviewArchive -DestinationPath $webviewRoot }

$jsonVersion = 'v3.12.0'
$jsonRoot = Join-Path $toolsRoot 'json'
New-Item -ItemType Directory -Path $jsonRoot -Force | Out-Null
$jsonHeader = Join-Path $jsonRoot 'json.hpp'
if (!(Test-Path -LiteralPath $jsonHeader)) { Invoke-WebRequest -Uri ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/single_include/nlohmann/json.hpp') -OutFile $jsonHeader -UseBasicParsing -TimeoutSec 90 }
if (!(Test-Path -LiteralPath (Join-Path $jsonRoot 'LICENSE.MIT'))) { Invoke-WebRequest -Uri ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/LICENSE.MIT') -OutFile (Join-Path $jsonRoot 'LICENSE.MIT') -UseBasicParsing -TimeoutSec 90 }
Write-Host 'Project-local Zig, WebView2 SDK and JSON headers are ready.'
