@echo off
rem Windows: double-click to install once and open the app at http://127.0.0.1:8808
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js 24 is required: https://nodejs.org & pause & exit /b 1)
if not exist node_modules\deepagents call npm ci --include=optional --no-audit --no-fund || (pause & exit /b 1)
start "" cmd /c "timeout /t 4 >nul & start http://127.0.0.1:8808"
call npm start
pause
