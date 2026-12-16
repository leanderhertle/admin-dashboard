# Baut die React-Version komplett: Oberfläche (Vite) -> App (PyInstaller) -> Installer (Inno Setup).
# Läuft lokal und im GitHub-Workflow gleich:
#   powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1            (Version aus VERSION.txt)
#   powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1 -Version 6.0.3
# Beendet KEINE laufende App (anders als das alte build.bat) – das macht erst der Installer beim Installieren.
param([string]$Version = '', [string]$Python = 'python')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
function Step($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }
function Check($what) { if ($LASTEXITCODE -ne 0) { throw "$what fehlgeschlagen (Exit $LASTEXITCODE)" } }

if ($Version) { [IO.File]::WriteAllText("$PSScriptRoot\VERSION.txt", $Version) }
$ver = (& $Python make_version.py).Trim(); Check 'make_version.py'
Write-Host "Version: $ver"

Step 'Oberfläche bauen (npm)'
if (-not (Test-Path node_modules)) { npm ci; Check 'npm ci' }
npm run build; Check 'npm run build'
if (-not (Test-Path dashboard.html)) { throw 'dashboard.html fehlt nach dem Build' }

Step 'Python-Pakete'
& $Python -m pip install --upgrade --quiet pywebview pywin32 pyinstaller pyinstaller-hooks-contrib psutil opencv-python-headless; Check 'pip install'

Step 'App bauen (PyInstaller)'
if (-not (Test-Path splash.png)) { powershell -NoProfile -ExecutionPolicy Bypass -File make_splash.ps1 }
$splash = @()
cmd /c "$Python -c ""import tkinter"" >nul 2>&1"  # über cmd: in PowerShell 5.1 würde 2>`$null mit Stop abbrechen
if ($LASTEXITCODE -eq 0 -and (Test-Path splash.png)) { $splash = @('--splash', 'splash.png') } else { Write-Host 'Hinweis: ohne Startbildschirm (tkinter fehlt)' }
foreach ($d in 'build', 'dist\AdminDashboardReact') { if (Test-Path $d) { Remove-Item $d -Recurse -Force } }
if (Test-Path AdminDashboardReact.spec) { Remove-Item AdminDashboardReact.spec -Force }
$pyArgs = @('pyi_build.py', '--clean', '--noconfirm', '--noconsole', '--onedir', '--name', 'AdminDashboardReact',
  '--icon', 'app.ico', '--version-file', 'version_info.txt') + $splash + @(
  '--add-data', 'dashboard.html;.', '--add-data', 'legacy_dashboard.html;.', '--add-data', 'app.ico;.',
  '--add-data', 'VERSION.txt;.', '--add-data', 'gesicht;gesicht',
  '--hidden-import', 'updater', '--hidden-import', 'ed25519', '--hidden-import', 'win32com.client', '--hidden-import', 'pythoncom',
  '--hidden-import', 'pywintypes', '--hidden-import', 'win32timezone', '--hidden-import', 'cv2', 'app.py')
& $Python @pyArgs; Check 'PyInstaller'
if (-not (Test-Path dist\AdminDashboardReact\AdminDashboardReact.exe)) { throw 'AdminDashboardReact.exe fehlt' }

Step 'Installer bauen (Inno Setup)'
$iscc = @("$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe", "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc -and $env:GITHUB_ACTIONS) {
  choco install innosetup -y --no-progress | Out-Null
  $iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe"
}
if (-not $iscc -or -not (Test-Path $iscc)) { throw 'Inno Setup (ISCC.exe) nicht gefunden – https://jrsoftware.org/isdl.php' }
& $iscc /Q "/DAppVer=$ver" AdminDashboardReact.iss; Check 'Inno Setup'
$out = "installer\AdminDashboardReact-Setup-$ver.exe"
if (-not (Test-Path $out)) { throw "$out fehlt" }
Write-Host "`nFertig: $out" -ForegroundColor Green
