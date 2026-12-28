@echo off
setlocal
set "APP_DIR=%~dp0"
set "BUN=%USERPROFILE%\.bun\bin\bun.exe"
if not exist "%BUN%" set "BUN=bun"
"%BUN%" run "%APP_DIR%packages\cli\src\index.ts" %*
exit /b %ERRORLEVEL%
