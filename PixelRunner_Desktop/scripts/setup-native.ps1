[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projectRoot = Split-Path -Parent $PSScriptRoot
$toolsRoot = Join-Path $projectRoot '.tools'
New-Item -ItemType Directory -Path $toolsRoot -Force | Out-Null

function Get-DependencyHash([string]$File) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  $stream = [System.IO.File]::OpenRead($File)
  try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '').ToLowerInvariant() }
  finally { $stream.Dispose(); $sha.Dispose() }
}

function Get-VerifiedArchive([string]$Uri, [string]$Destination, [string]$Sha256) {
  if ($Sha256 -notmatch '^[a-f0-9]{64}$') { throw 'A pinned SHA-256 is required' }
  if (!(Test-Path -LiteralPath $Destination)) {
    Write-Host ('Downloading ' + $Uri)
    $tmpPath = $Destination + '.tmp'
    if (Test-Path -LiteralPath $tmpPath) { Remove-Item -LiteralPath $tmpPath -Force }
    $lastError = $null
    for ($attempt = 1; $attempt -le 3; $attempt++) {
      try {
        Invoke-WebRequest -Uri $Uri -OutFile $tmpPath -UseBasicParsing -TimeoutSec 300
        if ((Get-DependencyHash $tmpPath) -ne $Sha256) { throw ('Download checksum mismatch: ' + $Uri) }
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
  if ((Get-DependencyHash $Destination).ToLowerInvariant() -ne $Sha256) {
    throw ('Archive checksum mismatch: ' + $Destination)
  }
}

$zigCompiler = Join-Path $projectRoot 'node_modules/@zigc/win32-x64/bin/zig.exe'
if (!(Test-Path -LiteralPath $zigCompiler)) { throw 'Run npm install first to acquire the project-local Zig compiler.' }

$webviewVersion = '1.0.4370.26'
$webviewArchive = Join-Path $toolsRoot ('webview2-' + $webviewVersion + '.zip')
Get-VerifiedArchive ('https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/' + $webviewVersion + '/microsoft.web.webview2.' + $webviewVersion + '.nupkg') $webviewArchive '1c0dacac84b70109b3fd42f90c53a0ba942abc3a87590d7a4e0ccd86e4a06cf4'
$webviewRoot = Join-Path $toolsRoot 'webview2'
$webviewHeader = Join-Path $webviewRoot 'build/native/include/WebView2.h'
$webviewDll = Join-Path $webviewRoot 'build/native/x64/WebView2Loader.dll'
if (!(Test-Path -LiteralPath $webviewRoot)) {
  [System.IO.Compression.ZipFile]::ExtractToDirectory($webviewArchive, $webviewRoot)
}
if ((Get-DependencyHash $webviewHeader) -ne '4e47763725f507235e8a12f35b9f41d7e348586153414c39fc1e9108875c181f' -or
    (Get-DependencyHash $webviewDll) -ne '37996d81f0f3a13e93549f74f722fce25d70b00e93e4a470c34b75d7231bfd1d') {
  throw 'WebView2 SDK checksum mismatch. Inspect the .tools/webview2 cache before retrying.'
}

$jsonVersion = 'v3.12.0'
$jsonRoot = Join-Path $toolsRoot 'json'
New-Item -ItemType Directory -Path $jsonRoot -Force | Out-Null
$jsonHeader = Join-Path $jsonRoot 'json.hpp'
Get-VerifiedArchive ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/single_include/nlohmann/json.hpp') $jsonHeader 'aaf127c04cb31c406e5b04a63f1ae89369fccde6d8fa7cdda1ed4f32dfc5de63'
Get-VerifiedArchive ('https://raw.githubusercontent.com/nlohmann/json/' + $jsonVersion + '/LICENSE.MIT') (Join-Path $jsonRoot 'LICENSE.MIT') '46a65cffd1ea955132d95a8dd921640714a8d6b537d2e4e482d31145ae95b603'
Write-Host 'Project-local Zig, WebView2 SDK and JSON headers are ready.'
