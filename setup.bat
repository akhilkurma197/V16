@echo off
rem Run once on each computer. Needs Python 3.10+ and Node.js 20.19+, and an internet connection.
setlocal
cd /d "%~dp0"
set "VENV=%LOCALAPPDATA%\v16-venv"

echo [1/4] Python packages and C++ compiler
if not exist "%VENV%\Scripts\python.exe" python -m venv "%VENV%" || goto failed
"%VENV%\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt || goto failed

echo [2/4] CPU engine
"%VENV%\Scripts\python.exe" -m v16.build || goto failed

echo [3/4] Interface
pushd ui
call npm ci --no-fund --no-audit || (popd & goto failed)
call npm run build || (popd & goto failed)
popd

echo [4/4] Tests
"%VENV%\Scripts\python.exe" -m pytest || goto failed

echo.
echo Ready. Double-click start.bat to open the simulator.
if not "%1"=="--no-pause" pause
exit /b 0

:failed
echo.
echo Setup stopped because of the error above.
if not "%1"=="--no-pause" pause
exit /b 1
