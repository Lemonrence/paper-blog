@echo off
setlocal
cd /d "%~dp0.."
set "PATH=%CD%\.tools\runtime\node-v24.24.0-win-x64;%CD%\.tools\pm\node_modules\.bin;%PATH%"
set NUXT_TELEMETRY_DISABLED=1
call pnpm %*
