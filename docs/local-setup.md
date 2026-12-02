# VectorAI — Local Setup & Service Guide (MVP 0)

## Prerequisites
- **Node.js**: `>= 20.0.0` (verified on `v20.20.0`)
- **npm**: `>= 10.0.0` (verified on `10.8.2`)
- **Python**: `>= 3.11` (verified on `3.12.10`)

## Default Ports
- **Web (`apps/web`)**: `http://localhost:3000`
- **API (`apps/api`)**: `http://localhost:4000`
- **Processor (`services/processor`)**: `http://localhost:8000`

## 1. Environment Configuration
Copy `.env.example` if you need custom ports or URLs (defaults work out of the box):
```powershell
Copy-Item .env.example .env
```

## 2. Install Dependencies

### Node.js monorepo (`packages/contracts`, `apps/api`, `apps/web`)
```powershell
npm install
```

### Python FastAPI Processor (`services/processor`)
If `python` is not on `PATH` (for example on Windows where Python 3.12 is installed under `%LOCALAPPDATA%\Programs\Python\Python312`), reference the interpreter explicitly:
```powershell
& "$env:LOCALAPPDATA\Programs\Python\Python312\python.exe" -m venv services\processor\.venv
services\processor\.venv\Scripts\python.exe -m pip install -r services\processor\requirements.txt
```

## 3. Run Each Service Independently

### Terminal 1 — FastAPI Processor (`:8000`)
```powershell
cd services\processor
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### Terminal 2 — Express API (`:4000`)
```powershell
npm run build:contracts
npm run dev:api
```

### Terminal 3 — Next.js Web (`:3000`)
```powershell
npm run dev:web
```

## 4. Health Check & Integration Verification

Direct health checks:
```powershell
curl.exe -s http://localhost:8000/health
curl.exe -s http://localhost:4000/health
```

API-to-Processor integration health check:
```powershell
curl.exe -s http://localhost:4000/health/processor
```

IR v1.0 contract metadata endpoint:
```powershell
curl.exe -s http://localhost:4000/api/contracts/ir
```

Automated tests:
```powershell
npm run build:contracts
npm run test:contracts
npm run build:api
npm run test:api
services\processor\.venv\Scripts\python.exe -m pytest services\processor\tests
```
