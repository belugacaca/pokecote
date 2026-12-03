@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n est pas installe. Telecharge-le sur https://nodejs.org puis relance ce fichier.
  pause
  exit /b 1
)
echo Pokecote demarre. Garde cette fenetre ouverte, puis va sur http://127.0.0.1:3000
start "" http://127.0.0.1:3000
node server.js
pause
