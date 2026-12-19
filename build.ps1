# Builds the standalone Krypton Browser app (Chromium engine) into %USERPROFILE%\krypton-app
#   powershell -ExecutionPolicy Bypass -File build.ps1
# -Streaming builds "Krypton Streaming Mode": same app without the Electron fuses, because castLabs will not playback-sign a fused exe
param([string]$Out, [switch]$Streaming)
$name = if ($Streaming) { 'Krypton Streaming Mode' } else { 'Krypton Browser' }
if (-not $Out) { $Out = Join-Path $env:USERPROFILE $(if ($Streaming) { 'krypton-bigscreen' } else { 'krypton-app' }) }
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$src  = Join-Path $root 'chromium'
$bd   = Join-Path $env:USERPROFILE 'snwleopard-build'
$dist = Join-Path $bd 'node_modules\electron\dist'

if (-not (Test-Path "$dist\electron.exe")) {
  New-Item -ItemType Directory -Force $bd | Out-Null
  Push-Location $bd
  if (-not (Test-Path package.json)) { '{"name":"snw-build","version":"1.0.0","private":true}' | Set-Content package.json }
  npm install --save-dev "github:castlabs/electron-releases#v45.5.0+wvcus" rcedit "@electron/asar" electron-chrome-extensions
  node node_modules\electron\install.js
  Pop-Location
}
if (Get-Process Krypton -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Out\*" }) { throw "Krypton is running from $Out. Close it, then build again." }

Write-Host 'Copying Chromium runtime...'
robocopy $dist $Out /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if (Test-Path "$Out\Krypton.exe") { Remove-Item "$Out\Krypton.exe" -Force }
Move-Item "$Out\electron.exe" "$Out\Krypton.exe"
Remove-Item "$Out\resources\default_app.asar" -Force -ErrorAction SilentlyContinue

Write-Host 'Packing app...'
$stage = Join-Path $bd 'stage'
robocopy $src $stage /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
foreach ($mod in 'electron-chrome-extensions','debug','ms') { robocopy (Join-Path $bd "node_modules\$mod") (Join-Path $stage "node_modules\$mod") /MIR /NFL /NDL /NJH /NJS /NP | Out-Null }
# patch the packaged copy of electron-chrome-extensions: Chromium now also exposes a native `browser` alias (used by Proton Pass), so mirror the patched APIs onto it
$pre = Join-Path $stage 'node_modules\electron-chrome-extensions\dist\chrome-extension-api.preload.js'
$pc = [IO.File]::ReadAllText($pre)
$mirror = 'if (globalThis.browser && globalThis.browser !== chrome) { for (const k of Object.keys(apiDefinitions)) { try { if (k in chrome) Object.defineProperty(globalThis.browser, k, { value: chrome[k], enumerable: true, configurable: true }); } catch (e) {} } }'
$pc2 = [regex]::Replace($pc, '(delete globalThis\.electron;)', ($mirror + ' $1'), 1)
if ($pc2 -eq $pc) { throw 'Could not patch the extensions preload.' }
[IO.File]::WriteAllText($pre, $pc2)
node (Join-Path $bd 'node_modules\@electron\asar\bin\asar.mjs') pack $stage "$Out\resources\app.asar"

Write-Host 'Branding exe...'
$ico = Join-Path $src $(if ($Streaming) { 'assets\bigscreen.ico' } else { 'assets\snwleopard.ico' })
$js = @"
import('rcedit').then(async m => {
  const rc = m.rcedit || m.default;
  await rc(process.argv[2], { icon: process.argv[3], 'version-string': { ProductName: process.argv[4], FileDescription: process.argv[4], CompanyName: 'Krypton Browser', InternalName: 'Krypton', OriginalFilename: 'Krypton.exe', LegalCopyright: 'Krypton Browser' }, 'file-version': '1.0.0', 'product-version': '1.0.0' });
}).catch(e => { console.error(e); process.exit(1); });
"@
Set-Content (Join-Path $bd 'brand.mjs') $js
Push-Location $bd    # the fresh copy can be briefly locked (virus scanner), so retry and verify instead of shipping Electron's icon
for ($i = 1; $i -le 8; $i++) { Start-Sleep -Seconds 2; node brand.mjs "$Out\Krypton.exe" $ico $name; if ($LASTEXITCODE -eq 0 -and (Get-Item "$Out\Krypton.exe").VersionInfo.ProductName -eq $name) { break } }
Pop-Location
if ((Get-Item "$Out\Krypton.exe").VersionInfo.ProductName -ne $name) { throw 'Could not brand the exe.' }
Copy-Item $ico "$Out\resources\krypton.ico" -Force   # icon Windows shows in its Settings and file lists
if ($Streaming) { Set-Content "$Out\resources\streaming" 'streaming' } else {
Write-Host 'Locking down Electron fuses (cookie encryption on, node/debug entry points off)...'
if (-not (Test-Path (Join-Path $bd 'node_modules\@electron\fuses'))) { Push-Location $bd; npm install --save-dev "@electron/fuses"; Pop-Location }
$fz = @"
import { flipFuses, FuseVersion, FuseV1Options } from '@electron/fuses';
await flipFuses(process.argv[2], {
  version: FuseVersion.V1,
  resetAdHocDarwinSignature: false,
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableCookieEncryption]: true,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: false
});
"@
Set-Content (Join-Path $bd 'fuses.mjs') $fz
Push-Location $bd
for ($i = 1; $i -le 5; $i++) { Start-Sleep -Seconds 2; node fuses.mjs "$Out\Krypton.exe" 2>$null; if ($LASTEXITCODE -eq 0) { break } }
if ($LASTEXITCODE -ne 0) { throw 'Could not set Electron fuses.' }
Pop-Location
}
# Widevine playback (VMP) signature, needed by Disney+, Netflix etc. Must stay the last step: any later change to the exe breaks it.
# Only the streaming build can be signed. One-time setup:  python -m pip install castlabs-evs ; python -m castlabs_evs.account signup
if ($Streaming) {
Write-Host 'Signing for protected video playback...'
$ea = $ErrorActionPreference; $ErrorActionPreference = 'Continue'
python -m castlabs_evs.vmp --no-ask sign-pkg $Out
$signed = $LASTEXITCODE -eq 0
$ErrorActionPreference = $ea
if (-not $signed) { Write-Warning 'Not playback-signed (is your castLabs account signed in?). Disney+ and similar will refuse to play.' }
}
Write-Host "Built: $Out\Krypton.exe"
