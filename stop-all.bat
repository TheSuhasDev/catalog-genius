@echo off
setlocal EnableExtensions

REM Anchor execution to the repository root (folder containing this script)
cd /d "%~dp0"
set "ROOT=%~dp0"

echo ============================================================
echo   Catalog Genius - Stopping All Services
echo ============================================================
echo.

REM 1. Close titled service windows and terminate their child process trees
for %%T in ("CG - Client" "CG - API" "CG - AI service") do (
    echo [INFO] Stopping window: %%~T...
    taskkill /FI "WINDOWTITLE eq %%~T*" /T /F >nul 2>&1
)

REM 2. Fallback sweep for Windows Terminal / elevated window title prefixes and detached service trees
powershell -NoProfile -Command "$targets = @('CG - Client','CG - API','CG - AI service'); Get-Process cmd -ErrorAction SilentlyContinue | Where-Object { $title = $_.MainWindowTitle; $title -and ($targets | Where-Object { $title -like ('*' + $_ + '*') }) } | ForEach-Object { taskkill /PID $_.Id /T /F | Out-Null }"

REM 3. Ensure any lingering Catalog Genius listeners on 8000, 5000, 5173 terminate immediately
powershell -NoProfile -Command "foreach($p in 8000,5000,5173){ Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $proc = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.OwningProcess) -ErrorAction SilentlyContinue; if($proc -and $proc.CommandLine -match 'uvicorn|src[/\\]server\.js|vite'){ taskkill /PID $proc.ProcessId /T /F | Out-Null } } }"

REM 4. Run docker compose down when a compose file exists and Docker is reachable
set "HAS_COMPOSE=0"
if exist "%ROOT%docker-compose.yml" set "HAS_COMPOSE=1"
if exist "%ROOT%compose.yml" set "HAS_COMPOSE=1"

if "%HAS_COMPOSE%"=="1" (
    where docker >nul 2>&1
    if not errorlevel 1 (
        docker info >nul 2>&1
        if not errorlevel 1 (
            echo [INFO] Running docker compose down...
            docker compose down
        ) else (
            echo [WARN] Docker is not running; skipped docker compose down.
        )
    )
) else (
    echo [INFO] No docker-compose.yml present; skipped docker compose down.
)

echo.
echo [OK] Stop sequence finished.
exit /b 0
