@echo off
REM Ikki marta bosing. Lokal server ko'taradi va brauzerda ochadi.
cd /d "%~dp0"
set PORT=8080
echo Server: http://localhost:%PORT%  (to'xtatish uchun Ctrl+C)
start "" "http://localhost:%PORT%"
where node >nul 2>nul
if %errorlevel%==0 (
  node server.js
) else (
  python -m http.server %PORT%
)
