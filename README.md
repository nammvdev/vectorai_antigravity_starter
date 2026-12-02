# VectorAI

AI-assisted technical drawing raster/vector conversion with human review and geometry-first accuracy.

## Project documents

- `PROJECT_SPEC.md`: product scope, architecture, pipeline, IR, accuracy, roadmap.
- `AGENTS.md`: instructions for Antigravity coding agent.

## Current milestone

MVP 0 — Foundation:
- Next.js frontend
- Express API
- FastAPI processing service
- Health checks and local development documentation

See `PROJECT_SPEC.md` before implementation.

## Monorepo structure

- `apps/web`: Next.js App Router + TypeScript frontend (`http://localhost:3000`)
- `apps/api`: Node.js + Express + TypeScript API (`http://localhost:4000`)
- `services/processor`: Python + FastAPI processing service (`http://localhost:8000`)
- `packages/contracts`: Shared TypeScript contracts & IR v1.0 JSON Schema
- `docs/`: Architecture decisions (`docs/architecture-decisions.md`) and local setup (`docs/local-setup.md`)

## Quick start (MVP 0)

1. Install Node workspace dependencies:
   ```powershell
   npm install
   ```
2. Create the Python virtual environment and install processor dependencies:
   ```powershell
   & "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m venv services\processor\.venv
   services\processor\.venv\Scripts\python.exe -m pip install -r services\processor\requirements.txt
   ```
3. Build shared contracts and start each service in its own terminal:
   - Processor (`:8000`): `cd services\processor; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload`
   - API (`:4000`): `npm run build:contracts; npm run dev:api`
   - Web (`:3000`): `npm run dev:web`
4. Verify health endpoints:
   - Processor: `curl.exe -s http://localhost:8000/health`
   - API: `curl.exe -s http://localhost:4000/health`
   - API -> Processor bridge: `curl.exe -s http://localhost:4000/health/processor`

For full details, port configuration, and test commands, see [docs/local-setup.md](docs/local-setup.md).
