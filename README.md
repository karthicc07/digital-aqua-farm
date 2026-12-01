# Digital Aqua Farm — AI Digital Twin Web App

Real-time prawn aquaculture farm management platform with SQLite persistence, IoT telemetry ingestion, autonomous AI autopilot, Python ODE & bioenergetic simulation engine, and interactive 3D digital twin.

## Quick Start (Local)

1. Install Python Twin dependencies (recommended once):
   ```bash
   pip install -r twin/backend/requirements.txt
   ```
2. Start the platform (Node >= 22.13 / 24):
   ```bash
   npm start
   ```
   - Dashboard & API: `http://127.0.0.1:3000`
   - Managed FastAPI Digital Twin sidecar (auto-started on port `8000` when Python deps are installed): `http://127.0.0.1:8000/docs`
   - Health check endpoint: `http://127.0.0.1:3000/health`
3. Run automated tests:
   ```bash
   npm test
   ```

## Backend Processes & Production Architecture

- **Persistent Python ODE Worker (`src/python_worker.js` + `twin/backend/app/twin_worker.py`)**: Keeps Pydantic, bioenergetic growth, and ODE simulation engines warm in memory over JSON-RPC stdio so `/api/twin/forecast` and `/api/twin/what-if` execute in milliseconds with automatic crash recovery.
- **Managed FastAPI Digital Twin Sidecar (`twin/backend/app/main.py`)**: Auto-launched and supervised by `server.js` (set `DISABLE_TWIN_API=1` to disable or `TWIN_API_URL` to connect to an external instance).
- **Transactional Background Loop (`src/engine.js`)**: Runs every 5 seconds inside SQLite transactions (`BEGIN IMMEDIATE ... COMMIT`) to accumulate machine runtime/kWh, enforce machine schedules, trigger scheduled feeding reminders, simulate pond physics, execute AI Auto-Pilot rules, and run periodic DB maintenance (expired session cleanup, log retention, WAL checkpoints).
- **SQLite WAL + Indexed Queries (`src/db.js`, `src/routes.js`)**: Uses WAL mode, query indexes, bounded snapshot queries, and SQL aggregates for O(1) dashboard responsiveness under continuous IoT telemetry.
- **HTTP Optimization & Security (`server.js`, `src/auth.js`)**: Gzip compression and `ETag`/`304` caching for large 3D assets (`public/twin/realistic.html`, `.glb` models), SSE `: keepalive` heartbeats, HTTPS-aware `Secure` cookies, auth rate limiting, `X-API-Key` enforcement on `/api/telemetry`, and graceful `SIGTERM`/`SIGINT` shutdown.

## Deploying from GitHub

This repository is pre-configured for GitHub-connected deployments:

- **GitHub Actions CI (`.github/workflows/ci.yml`)**: Automatically runs `npm test`, FastAPI endpoint verification, and Docker build validation on every push/PR.
- **Render (`render.yaml`)**: Push this repo to GitHub → **New + → Blueprint** (or Web Service using Docker) → Render automatically provisions the Node 24 + Python container with `/health` checks and a persistent `/data` disk for `aquafarm.db`.
- **Railway (`railway.toml`)**: Push this repo to GitHub → **New Project → Deploy from GitHub repo** → attach a persistent Volume mounted at `/data` with `DB_PATH=/data/aquafarm.db`.
- **Docker / VPS (`Dockerfile`, `docker-compose.yml`)**:
  ```bash
  docker compose up -d --build
  ```

## Shared Values & AI Auto-Pilot (3D Twin <-> Dashboard)

- **Realistic 3D Twin** (default tab on **3D Farm View**) = `public/twin/realistic.html`, embedded in the dashboard.
- Two-way sync: toggling an aerator / feeder / pump in the 3D twin updates the dashboard database, and Machine Control / AI Auto-Pilot changes reflect live in 3D.
- Keys inside the twin: `V` walk mode, `E` interact, `M` SCADA monitor, `G` season, `N` day/night, `C` camera, `6`/`7`/`8`/`9` machines.
- **AI Auto-Pilot ON**: keeps both aerators on, operates pump + inlet/outlet valves for water exchange when NH3 / NO2 / pH / waste feed rise, pauses the feeder under stress, and logs every AI action in the dashboard AI feed.
