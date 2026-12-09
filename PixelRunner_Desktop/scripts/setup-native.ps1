[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $projectRoot '.tools'
New-Item -ItemType Directory -Path $toolsRoot -Force | Out-Null

function Get-VerifiedArchive([string]$Uri, [string]$Destination, [string]$Sha256) {
  if (!(Test-Path -LiteralPath $Destination)) {
    Write-Host ('Downloading ' + $Uri)
    $tmpPath = $Destination + '.tmp'
    if (Test-Path -LiteralPath $tmpPath) { Remove-Item -LiteralPath $tmpPath -Force }
    $lastError = $null
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      try {
        Invoke-WebRequest -Uri $Uri -OutFile $tmpPath -UseBasicParsing -TimeoutSec 300
        Move-Item -LiteralPath $tmpPath -Destination $Destination -Force
        $lastError = $null
        break
      } catch {
        $lastError = $_
        if (Test-Path -LiteralPath $tmpPath) { Remove-Item -LiteralPath $tmpPath -Force -ErrorAction SilentlyContinue }
        if ($attempt -lt 3) {
          Write-Host ('Download attempt ' + $attempt + ' failed, retrying...')
          Start-Sleep -Seconds (2 * $attempt)
        }
      }
    }
    if ($lastError) { throw $lastError }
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
$webviewHeader = Join-Path $webviewRoot 'build/native/include/WebView2.h'
$webviewDll = Join-Path $webviewRoot 'build/native/x64/WebView2Loader.dll'
if (!(Test-Path -LiteralPath $webviewHeader) -or !(Test-Path -LiteralPath $webviewDll)) {
  if (Test-Path -LiteralPath $webviewRoot) { Remove-Item -LiteralPath $webviewRoot -Recurse -Force }
  [System.IO.Compression.ZipFile]::ExtractToDirectory($webviewArchive, $webviewRoot)
  if (!(Test-Path -LiteralPath $webviewHeader) -or !(Test-Path -LiteralPath $webviewDll)) {
    throw ('WebView2 SDK extraction incomplete: ' + $webviewRoot)
  }
}

$jsonVersion = 'v3.12.0'
$jsonRoot = Join-Path $toolsRoot 'json'
New-Item -ItemType Directory -Path $jsonRoot -Force | Out-Null
$jsonHeader = Join-Path $jsonRoot 'json.hpp'
Get-VerifiedArchive ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/single_include/nlohmann/json.hpp') $jsonHeader ''
Get-VerifiedArchive ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/LICENSE.MIT') (Join-Path $jsonRoot 'LICENSE.MIT') ''
Write-Host 'Project-local Zig, WebView2 SDK and JSON headers are ready.'
