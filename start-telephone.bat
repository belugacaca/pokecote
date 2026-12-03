@echo off
chcp 65001 >nul
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js n est pas installe. Telecharge-le sur https://nodejs.org puis relance ce fichier.
  pause
  exit /b 1
)
set HOST=0.0.0.0
echo.
echo Garde cette fenetre ouverte. Sur ton telephone (meme Wi-Fi que ce PC),
echo ouvre l adresse "Sur ton telephone" affichee ci-dessous.
echo Si Windows demande d autoriser l acces, coche "Reseaux prives" puis Autoriser.
echo.
node server.js
pause
