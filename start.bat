@echo off
cd /d "%~dp0"
set "PY=%LOCALAPPDATA%\v16-venv\Scripts\python.exe"
if not exist "%PY%" goto setup
if not exist engine\build\v16.dll goto setup
if not exist ui\dist\index.html goto setup

start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8016"
"%PY%" -m v16.server
pause
exit /b

:setup
echo V16 is not set up on this computer yet. Run setup.bat first.
pause
