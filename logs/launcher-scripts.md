# Windows Launcher Scripts Session Note (2026-12-11)

## Changes
- Added root `start-all.bat`:
  - Anchors working directory via `cd /d "%~dp0"`.
  - Checks presence of `ai\.env`, `api\.env`, and `client\.env` without printing or reading secret values.
  - Detects remote/cloud vs local Redis and MongoDB URIs safely; supports `docker compose up -d redis` when a compose file exists or warns cleanly if Docker/local services are unavailable, and skips local checks when remote/Atlas URIs are configured.
  - Starts `"CG - AI service"` (`ai\venv\Scripts\activate.bat` + `python -m uvicorn main:app --port 8000`), `"CG - API"` (`npm run start`), and `"CG - Client"` (`npm run dev`), polling each service's real health endpoint (`http://127.0.0.1:8000/health`, `http://127.0.0.1:5000/health`, and `http://localhost:5173/`) sequentially before launching `http://localhost:5173`.
- Added root `stop-all.bat`:
  - Closes `"CG - Client"`, `"CG - API"`, and `"CG - AI service"` windows and terminates child process trees, plus runs `docker compose down` if a compose file is present.
- Updated `README.md` and `PROGRESS.md`. Zero changes inside `client/`, `api/`, or `ai/`.
