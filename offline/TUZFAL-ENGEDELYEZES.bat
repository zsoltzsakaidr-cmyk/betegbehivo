@echo off
chcp 65001 >nul
rem Engedelyezi, hogy a tablet elerje ezt a gepet a helyi wifin (8080-8090-es port). Rendszergazdai jog kell hozza.
net session >nul 2>&1
if %errorlevel% neq 0 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
netsh advfirewall firewall delete rule name="Betegbehivo helyi mod" >nul 2>&1
netsh advfirewall firewall add rule name="Betegbehivo helyi mod" dir=in action=allow protocol=TCP localport=8080-8090 profile=any
echo.
echo  Kesz. A tablet mostantol eleri ezt a gepet a helyi wifin.
echo  (Ezt csak egyszer kell lefuttatni.)
echo.
pause
