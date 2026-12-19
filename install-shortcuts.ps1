# Creates Krypton Browser shortcuts (Desktop + Start menu) for the standalone Chromium app built by build.ps1
param([string]$AppDir = "$env:USERPROFILE\krypton-app")
$exe = Join-Path $AppDir 'Krypton.exe'
if (-not (Test-Path $exe)) { throw "Run build.ps1 first ($exe not found)." }
$sh = New-Object -ComObject WScript.Shell
foreach ($dir in @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs'))) {
  $lnk = $sh.CreateShortcut((Join-Path $dir 'Krypton Browser.lnk'))
  $lnk.TargetPath = $exe
  $lnk.WorkingDirectory = $AppDir
  $lnk.IconLocation = "$exe,0"
  $lnk.Description = 'Krypton Browser - private, encrypted browser'
  $lnk.Save()
  Write-Host "Created $dir\Krypton Browser.lnk"
  # Streaming Mode opens from inside Krypton (menu and taskbar), so it has no shortcut of its own
  foreach ($old in 'Krypton Streaming Mode.lnk','Krypton Streaming.lnk') { Remove-Item (Join-Path $dir $old) -Force -ErrorAction SilentlyContinue }
}
