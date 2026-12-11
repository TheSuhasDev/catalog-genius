@echo off
setlocal EnableExtensions DisableDelayedExpansion

REM Anchor execution to the repository root (folder containing this script)
cd /d "%~dp0"
set "ROOT=%~dp0"

echo ============================================================
echo   Catalog Genius - Starting All Services
echo ============================================================
echo.

REM 1. Check required service .env files without reading or printing values
set "MISSING_ENV=0"
if not exist "%ROOT%ai\.env" (
    echo [ERROR] Missing ai\.env - copy ai\.env.example to ai\.env first.
    set "MISSING_ENV=1"
)
if not exist "%ROOT%api\.env" (
    echo [ERROR] Missing api\.env - copy api\.env.example to api\.env first.
    set "MISSING_ENV=1"
)
if not exist "%ROOT%client\.env" (
    echo [ERROR] Missing client\.env - copy client\.env.example to client\.env first.
    set "MISSING_ENV=1"
)
if "%MISSING_ENV%"=="1" (
    echo.
    echo [ABORTED] Create the missing .env files before running start-all.bat.
    exit /b 1
)
echo [OK] Service .env files found: ai\.env, api\.env, client\.env

REM Verify virtual environment and npm dependencies exist
if not exist "%ROOT%ai\venv\Scripts\activate.bat" (
    echo [ERROR] Python virtual environment missing at ai\venv\. Run setup from README.md first.
    exit /b 1
)
if not exist "%ROOT%api\node_modules" (
    echo [ERROR] Node dependencies missing in api\node_modules. Run "npm --prefix api install".
    exit /b 1
)
if not exist "%ROOT%client\node_modules" (
    echo [ERROR] Node dependencies missing in client\node_modules. Run "npm --prefix client install".
    exit /b 1
)

REM 2. Redis check / Docker startup (handles both local Docker Redis and Redis Cloud)
set "HAS_COMPOSE=0"
if exist "%ROOT%docker-compose.yml" set "HAS_COMPOSE=1"
if exist "%ROOT%compose.yml" set "HAS_COMPOSE=1"

findstr /R /I "^REDIS_URL=.*localhost ^REDIS_URL=.*127\.0\.0\.1" "%ROOT%api\.env" >nul 2>&1
set "REDIS_IS_LOCAL=%ERRORLEVEL%"

if "%HAS_COMPOSE%"=="1" goto :start_redis_compose
if "%REDIS_IS_LOCAL%"=="0" goto :check_local_redis
echo [OK] Redis configured for remote/cloud URL; skipping Docker Redis.
goto :check_mongo

:start_redis_compose
where docker >nul 2>&1
if errorlevel 1 (
    echo [WARN] docker-compose file found, but Docker CLI is not installed.
    goto :check_mongo
)
docker info >nul 2>&1
if errorlevel 1 (
    echo [WARN] Docker is not running. Start Docker Desktop if Redis runs via Docker.
    goto :check_mongo
)
echo [INFO] Starting Redis via docker compose...
docker compose up -d redis
if errorlevel 1 echo [WARN] "docker compose up -d redis" failed.
goto :check_mongo

:check_local_redis
where docker >nul 2>&1
if not errorlevel 1 (
    docker info >nul 2>&1
    if errorlevel 1 echo [WARN] Local REDIS_URL detected and Docker is not running.
)
call :check_tcp 127.0.0.1 6379
if errorlevel 1 (
    echo [WARN] Local Redis not reachable on 127.0.0.1:6379. API /health may report degraded until started.
) else (
    echo [OK] Local Redis reachable on 127.0.0.1:6379.
)

:check_mongo
REM 3. MongoDB check / startup (handles Atlas URI vs local MongoDB)
findstr /R /I "^MONGO_URI=mongodb+srv:" "%ROOT%api\.env" >nul 2>&1
if not errorlevel 1 (
    echo [OK] MongoDB Atlas URI detected; skipping local MongoDB service.
    goto :start_services
)
findstr /R /I "^MONGO_URI=.*localhost ^MONGO_URI=.*127\.0\.0\.1" "%ROOT%api\.env" >nul 2>&1
if errorlevel 1 (
    echo [OK] External MongoDB URI detected; skipping local MongoDB service.
    goto :start_services
)
echo [INFO] Local MongoDB URI detected; checking port 27017...
call :check_tcp 127.0.0.1 27017
if not errorlevel 1 (
    echo [OK] Local MongoDB reachable on 127.0.0.1:27017.
    goto :start_services
)
net start MongoDB >nul 2>&1
call :check_tcp 127.0.0.1 27017
if errorlevel 1 (
    echo [ERROR] Local MongoDB is not running on 127.0.0.1:27017. Start MongoDB and retry.
    exit /b 1
)
echo [OK] Local MongoDB started on 127.0.0.1:27017.

:start_services
echo.

REM 4. Start AI service (port 8000) and wait for GET /health (repo route is /health, not /ai/health)
echo [1/3] Starting CG - AI service on port 8000...
start "CG - AI service" cmd /k cd /d "%ROOT%ai" ^&^& call "venv\Scripts\activate.bat" ^&^& python -m uvicorn main:app --port 8000
call :wait_for_url "http://127.0.0.1:8000/health" "CG - AI service" 60
if errorlevel 1 exit /b 1

REM 5. Start API + BullMQ worker (port 5000) and wait for GET /health (repo route is /health, not /api/health)
echo [2/3] Starting CG - API on port 5000...
start "CG - API" cmd /k cd /d "%ROOT%api" ^&^& npm run start
call :wait_for_url "http://127.0.0.1:5000/health" "CG - API" 45
if errorlevel 1 exit /b 1

REM 6. Start React + Vite client (port 5173) and wait for response
echo [3/3] Starting CG - Client on port 5173...
start "CG - Client" cmd /k cd /d "%ROOT%client" ^&^& npm run dev
call :wait_for_url "http://localhost:5173/" "CG - Client" 30
if errorlevel 1 exit /b 1

echo.
echo ============================================================
echo   All Catalog Genius services are UP and ready!
echo ============================================================
echo   Client UI : http://localhost:5173
echo   API       : http://localhost:5000  [Health: http://localhost:5000/health]
echo   AI Service: http://localhost:8000  [Health: http://localhost:8000/health]
echo ============================================================
echo   Run stop-all.bat anytime to stop all services cleanly.
echo.

REM 7. Open browser once everything is ready
start "" "http://localhost:5173"
exit /b 0

:check_tcp
powershell -NoProfile -Command "$c=New-Object System.Net.Sockets.TcpClient; try { $c.Connect('%~1', [int]%~2); $c.Close(); exit 0 } catch { exit 1 }"
exit /b %ERRORLEVEL%

:wait_for_url
set "TARGET_URL=%~1"
set "SVC_NAME=%~2"
set "MAX_SECS=%~3"
powershell -NoProfile -Command "$u='%TARGET_URL%'; $max=[int]%MAX_SECS%; for($i=0; $i -lt $max; $i+=2){ try { $r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 3; if($r.StatusCode -eq 200){ exit 0 } } catch {}; Start-Sleep -Seconds 2 }; exit 1"
if errorlevel 1 (
    echo [ERROR] Timed out after %MAX_SECS%s waiting for %SVC_NAME% at %TARGET_URL%.
    echo         Check the "%SVC_NAME%" terminal window for details.
    exit /b 1
)
echo [OK] %SVC_NAME% responded HTTP 200 at %TARGET_URL%.
exit /b 0
