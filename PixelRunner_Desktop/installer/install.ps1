[CmdletBinding()]
param([string]$PhotoshopPath, [switch]$Uninstall, [switch]$WaitForExit)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$componentName = 'PixelRunner_Desktop'
$pluginId = 'com.tsune.pixelrunner.desktop.hybrid'
$payload = Join-Path $PSScriptRoot 'plugin'
. (Join-Path $PSScriptRoot 'operations.ps1')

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
  $valid = @($candidates | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'Photoshop.exe')) } | Sort-Object -Unique)
  $installed = @($valid | Where-Object { Test-Path -LiteralPath (Join-Path (Join-Path $_ 'Plug-ins') $componentName) })
  $others = @($valid | Where-Object { !(Test-Path -LiteralPath (Join-Path (Join-Path $_ 'Plug-ins') $componentName)) })
  return @($installed + $others)
}
function Wait-PhotoshopCloseDialog([string]$TargetPath) {
  if (!(Get-Process -Name Photoshop -ErrorAction SilentlyContinue)) { return $true }
  $form = New-Object System.Windows.Forms.Form
  $form.Text = '像素起子自动更新'
  $form.StartPosition = 'CenterScreen'
  $form.TopMost = $true
  $form.ClientSize = New-Object Drawing.Size(460,165)
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false
  $form.MinimizeBox = $false

  $label = New-Object Windows.Forms.Label
  $targetLine = if ($TargetPath) { "`r`n目标目录：$TargetPath" } else { '' }
  $label.Text = "新版本已校验就绪，请先保存图片并关闭 Photoshop。`r`nPhotoshop 关闭后会自动覆盖升级到原位置（资料全部保留）…$targetLine"
  $label.SetBounds(20,20,420,86)
  $form.Controls.Add($label)

  $cancelBtn = New-Object Windows.Forms.Button
  $cancelBtn.Text = '取消更新'
  $cancelBtn.SetBounds(330,118,110,30)
  $cancelBtn.Add_Click({ $form.DialogResult = 'Cancel'; $form.Close() })
  $form.Controls.Add($cancelBtn)

  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = 400
  $timer.Add_Tick({
    if (!(Get-Process -Name Photoshop -ErrorAction SilentlyContinue)) {
      $timer.Stop()
      $form.DialogResult = 'OK'
      $form.Close()
    }
  })
  $form.Add_Shown({ $timer.Start() })
  $form.Add_FormClosed({ $timer.Stop(); $timer.Dispose() })

  return ($form.ShowDialog() -eq 'OK')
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
function Start-PhotoshopUnelevated([string]$PhotoshopExe) {
  # Avoid launching Photoshop elevated (which breaks Explorer drag-and-drop via UIPI
  # and can load the wrong %APPDATA% profile if a standard user authorized with another admin account).
  $currentUser = [Security.Principal.WindowsIdentity]::GetCurrent().Name
  $interactiveUser = ''
  try {
    $cs = Get-CimInstance -ClassName Win32_ComputerSystem -ErrorAction SilentlyContinue
    if ($cs -and $cs.UserName) { $interactiveUser = [string]$cs.UserName }
  } catch {}
  if ($interactiveUser -and ![string]::Equals($interactiveUser, $currentUser, [StringComparison]::OrdinalIgnoreCase)) {
    Show-Message "像素起子桌面版已自动升级完成！`r`n当前通过其他管理员账号授权，为保护你的个人资料，请手动重新打开 Photoshop。" '像素起子升级完成'
    return
  }
  $explorer = Join-Path $env:WINDIR 'explorer.exe'
  if (Test-Path -LiteralPath $explorer) {
    Start-Process -FilePath $explorer -ArgumentList ('"' + $PhotoshopExe + '"')
  } else {
    Show-Message "像素起子桌面版已自动升级完成！请手动重新打开 Photoshop。" '像素起子升级完成'
  }
}
try {
  $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
  $principal = New-Object Security.Principal.WindowsPrincipal($identity)
  if (!$principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $arguments = '-NoProfile -ExecutionPolicy Bypass -File "' + $PSCommandPath + '"'
    if ($PhotoshopPath) { $arguments += ' -PhotoshopPath "' + $PhotoshopPath.Replace('"','') + '"' }
    if ($Uninstall) { $arguments += ' -Uninstall' }
    if ($WaitForExit) { $arguments += ' -WaitForExit' }
    Start-Process -FilePath powershell.exe -ArgumentList $arguments -Verb RunAs -WindowStyle Hidden -Wait | Out-Null
    exit
  }
  if ($WaitForExit) {
    if (!(Wait-PhotoshopCloseDialog $PhotoshopPath)) { exit }
    Start-Sleep -Milliseconds 600
  } else {
    while (Get-Process -Name Photoshop -ErrorAction SilentlyContinue) {
      $answer = [System.Windows.Forms.MessageBox]::Show('请先保存图片并关闭所有 Photoshop，再点击「重试」继续安装。','请先关闭 Photoshop','RetryCancel','Information')
      if ($answer -ne 'Retry') { exit }
    }
  }
  if (!$PhotoshopPath) { $PhotoshopPath = Select-Photoshop (Get-PhotoshopPaths) }
  if (!$PhotoshopPath) { exit }
  $photoshopExe = Join-Path $PhotoshopPath 'Photoshop.exe'
  if (!(Test-Path -LiteralPath $photoshopExe)) { throw '所选文件夹中没有 Photoshop.exe。' }
  $PhotoshopPath = (Resolve-Path -LiteralPath $PhotoshopPath).Path
  if ((Get-Item -LiteralPath $photoshopExe).VersionInfo.FileMajorPart -lt 26) { throw '此版本需要 Photoshop 26.0 或以上。' }
  $pluginsRoot = Join-Path $PhotoshopPath 'Plug-ins'
  if ($Uninstall) {
    Uninstall-DesktopPayload $pluginsRoot
    Show-Message '程序已卸载。应用、提示词、API 配置和生成图片均已保留；以后重新安装即可继续使用。'; exit
  }
  Install-DesktopPayload $payload (Join-Path $PSScriptRoot 'checksums.json') $pluginsRoot
  if ($WaitForExit) {
    $reopen = [System.Windows.Forms.MessageBox]::Show("像素起子桌面版已自动升级完成！`r`n原有应用、提示词、API 密钥与设备授权均已保留。`r`n`r`n是否立即重新打开 Photoshop？",'像素起子升级完成','YesNo','Information')
    if ($reopen -eq 'Yes') { Start-PhotoshopUnelevated $photoshopExe }
    exit
  }
  Show-Message '安装完成！重新打开 Photoshop，在「增效工具 / 插件 → 像素起子桌面版 → 打开像素起子工作台」打开。已有资料会自动保留，并自动继承原版 PS 插件的设备授权与 API Key。'
} catch {
  [System.Windows.Forms.MessageBox]::Show($_.Exception.Message,'像素起子安装失败','OK','Error') | Out-Null
  exit 1
}
