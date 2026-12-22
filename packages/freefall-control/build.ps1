# Builds dist\freefall-control\ (a folder, so it starts at once instead of unpacking itself every time).
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
python -m venv .venv
$py = '.venv\Scripts\python.exe'
& $py -m pip install --quiet --disable-pip-version-check -r requirements.txt pyinstaller==6.22.3
if ($LASTEXITCODE -ne 0) { throw 'pip install failed' }
# Written once here, so the program does not have to work it out at every start.
& $py -c "import comtypes.client; comtypes.client.GetModule('UIAutomationCore.dll')"
if ($LASTEXITCODE -ne 0) { throw 'could not prepare UI Automation' }
$winrt = 'foundation', 'foundation.collections', 'devices.enumeration', 'globalization', 'graphics.imaging', 'media.capture', 'media.control', 'media.mediaproperties', 'media.ocr', 'storage.streams' | ForEach-Object { '--hidden-import', "winrt.windows.$_" }
& $py -m PyInstaller --noconfirm --clean --log-level WARN --onedir --console --name freefall-control --hidden-import comtypes.gen.UIAutomationClient --hidden-import comtypes.stream @winrt --collect-binaries winrt --exclude-module tkinter --exclude-module test run.py
if ($LASTEXITCODE -ne 0) { throw 'build failed' }
Copy-Item LICENSE, NOTICE.md dist\freefall-control
