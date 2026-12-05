@echo off
setlocal
chcp 65001 >nul
title 18N-MSPA - Create Member Folders

cd /d "%~dp0"
node tools\make-member-folders.mjs
if errorlevel 1 goto FAIL

echo.
pause
exit /b 0

:FAIL
echo   [ERROR] folder generation failed - see the message above.
pause
exit /b 1
