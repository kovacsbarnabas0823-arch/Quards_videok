@echo off
chcp 65001 >nul
title QUARDS Cinema Studio 8.0
cd /d "%~dp0"

set PY_CMD=
where py >nul 2>&1 && set PY_CMD=py -3
if "%PY_CMD%"=="" (
    where python >nul 2>&1 && set PY_CMD=python
)

if "%PY_CMD%"=="" (
    echo.
    echo [!] Python 3 nem talalhato ezen a gepen.
    echo     Telepitsd egyszeruen innen: https://www.python.org/downloads/
    echo     (Telepiteskor pipald be: "Add Python to PATH")
    echo.
    pause
    exit /b 1
)

set RUN_PY=%PY_CMD%

REM Ensure FFmpeg is available (either bundled bin\ffmpeg.exe, system PATH, or lightweight .venv imageio-ffmpeg)
if not exist "bin\ffmpeg.exe" (
    where ffmpeg >nul 2>&1
    if errorlevel 1 (
        if not exist ".venv\Scripts\python.exe" (
            echo [*] Elso inditas: FFmpeg MP4 motor automatikus telepitese ^(.venv^)...
            %PY_CMD% -m venv .venv
            .venv\Scripts\pip.exe install --quiet -r requirements.txt
        )
        set RUN_PY=.venv\Scripts\python.exe
    )
)

echo.
echo ============================================================
echo   QUARDS Cinema Studio 8.0 - Lokalis Szerver Inditasa
echo ============================================================
echo   Studio: http://localhost:3000/engine/quards_studio.html
echo   Hub:    http://localhost:3000/engine/hub.html
echo   (Az ablak bezarasaval a szerver is leall.)
echo ============================================================
echo.

start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:3000/engine/quards_studio.html"
%RUN_PY% serve.py
pause
