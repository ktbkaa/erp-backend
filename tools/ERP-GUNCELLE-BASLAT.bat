@echo off
REM KTB ERP: tek tikla guncelle + yeniden baslat (Windows). Veri SILINMEZ.
REM  1) ERP klasorunu bulur  2) main dalina gecer ve ceker (yerel degisiklikler stash'e alinir)
REM  3) npm install + migrate  4) 3000 portundaki eski sunucuyu kapatir, yenisini acar
setlocal EnableExtensions EnableDelayedExpansion
chcp 65001 >nul

set "ERP="
call :check "%~dp0"
call :check "%~dp0.."
for %%D in ("%USERPROFILE%\Desktop" "%USERPROFILE%\Documents" "%USERPROFILE%\OneDrive\Desktop" "%USERPROFILE%\OneDrive\Masaüstü" "%USERPROFILE%\OneDrive\Documents" "%USERPROFILE%\OneDrive\Belgeler" "%USERPROFILE%\source\repos" "%USERPROFILE%" "C:\") do (
  call :check "%%~D\erp-backend"
  call :check "%%~D\PROJE\erp-backend"
)
if not defined ERP (
  echo.
  echo  ERP klasoru bulunamadi. Bu dosyayi erp-backend klasorunun icine koyup tekrar cift tiklayin.
  pause
  exit /b 1
)
cd /d "%ERP%"
echo.
echo  ERP klasoru: %CD%
echo.

where git >nul 2>&1 || (echo  git bulunamadi. Git for Windows kurulu olmali. & pause & exit /b 1)
where npm.cmd >nul 2>&1 || (echo  npm bulunamadi. Node.js kurulu olmali. & pause & exit /b 1)

echo [1/5] Kod guncelleniyor (main)...
git fetch origin main || goto :fail
for /f "delims=" %%B in ('git rev-parse --abbrev-ref HEAD') do set "BRANCH=%%B"
git diff --quiet || set "DIRTY=1"
git diff --cached --quiet || set "DIRTY=1"
if defined DIRTY (
  echo  Yerel degisiklikler stash'e aliniyor: "ERP-GUNCELLE otomatik"
  git stash push -u -m "ERP-GUNCELLE otomatik" || goto :fail
)
if /i not "!BRANCH!"=="main" (
  echo  Dal: !BRANCH! - main'e geciliyor (eski dal silinmez^)
  git checkout main 2>nul || git checkout -b main origin/main || goto :fail
)
git pull --ff-only origin main || git merge --no-edit origin/main || goto :fail

findstr /r /b /c:"NODE_ENV=prod" .env >nul 2>&1 && (
  echo.
  echo  UYARI: .env icinde NODE_ENV=production var. Yerel kullanimda giris zorunlu olur.
  echo  Bu satiri silmeniz onerilir.
)

echo [2/5] npm install...
call npm.cmd install --no-audit --no-fund || goto :fail
echo [3/5] migrate...
call npm.cmd run migrate || goto :fail

echo [4/5] Eski sunucu kapatiliyor (port 3000)...
for /f "tokens=5" %%P in ('netstat -ano ^| findstr /r /c:":3000 .*LISTENING"') do taskkill /PID %%P /F >nul 2>&1

echo [5/5] Sunucu baslatiliyor...
start "KTB ERP sunucu" /d "%CD%" cmd /k npm.cmd start
timeout /t 8 /nobreak >nul
start "" "http://127.0.0.1:3000/"

echo.
echo  Tamam. Tarayici acildi. Sayfa bos gelirse Ctrl+F5 basin.
echo  Sunucu penceresi ("KTB ERP sunucu") acik kalmali.
echo.
pause
exit /b 0

:check
if defined ERP exit /b 0
if exist "%~1\package.json" if exist "%~1\index.js" if exist "%~1\db\migrate.js" set "ERP=%~f1"
exit /b 0

:fail
echo.
echo  Hata olustu. Yukaridaki satirlarin ekran goruntusunu gonderin.
pause
exit /b 1
