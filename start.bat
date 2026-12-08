@echo off
rem Запуск LabIDE без лишнего окна консоли
cd /d "%~dp0"

if exist "node_modules\electron\dist\electron.exe" (
  start "" "node_modules\electron\dist\electron.exe" .
  exit /b 0
)

echo.
echo Не найдены зависимости Electron.
echo Выполните в этой папке:  npm install
echo.
pause
