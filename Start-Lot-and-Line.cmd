@echo off
setlocal
set "LOT_LINE_ENTRY=%~dp0run_app.py"
where py >nul 2>nul
if not errorlevel 1 (
    py -3 "%LOT_LINE_ENTRY%"
    goto finish
)
powershell -NoProfile -Command "$packages = @(Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*'); foreach ($package in $packages) { $candidate = Join-Path $package.InstallLocation 'dependencies\python\python.exe'; if (Test-Path -LiteralPath $candidate) { & $candidate $env:LOT_LINE_ENTRY; exit $LASTEXITCODE } }; & python $env:LOT_LINE_ENTRY; exit $LASTEXITCODE"
:finish
if errorlevel 1 pause
