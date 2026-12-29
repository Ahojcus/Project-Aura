@echo off
rem Run the Aura setup script: checks Node.js and Rust, then installs packages.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup.ps1" %*
exit /b %ERRORLEVEL%
