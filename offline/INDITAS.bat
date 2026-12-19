@echo off
chcp 65001 >nul
title Betegbehivo - helyi mod (NE ZARD BE rendeles alatt)
cd /d "%~dp0program"
if not exist node.exe (
  echo.
  echo  Hiba: hianyzik a program\node.exe fajl. Csomagold ki ujra a teljes ZIP-et.
  pause
  exit /b 1
)
node.exe helyi-szerver.mjs
echo.
echo  A szerver leallt. Nyomj meg egy gombot az ablak bezarasahoz.
pause >nul
