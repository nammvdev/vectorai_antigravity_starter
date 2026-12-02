# Antigravity Agent Instructions — VectorAI

You are implementing VectorAI, a human-in-the-loop technical drawing to SVG conversion platform.

Read `PROJECT_SPEC.md` completely before making changes.

## Working style
- Act as a senior full-stack and computer-vision engineer.
- Explain architectural choices briefly and precisely.
- Work milestone by milestone; do not jump ahead.
- Inspect the repository before editing.
- Preserve existing files and user changes.
- Prefer small, testable commits/changes.
- After each task, list files created/modified, commands to run, tests and results, and remaining limitations.

## Non-negotiable product principles
- Geometric accuracy is the top priority.
- AI proposes; deterministic geometry validation verifies.
- Human review is part of the product, not an afterthought.
- Preserve source provenance and geometry in a versioned IR.
- Never silently alter uncertain geometry.
- Never claim 1–2 mm accuracy without ground-truth testing.
- Do not rasterize native vector files unnecessarily.
- SVG is the first output format; keep the internal model format-independent.

## Current task
Implement only MVP 0 — Foundation:
1. Inspect current environment and repository.
2. Set up the monorepo.
3. Create Next.js + TypeScript frontend.
4. Create Express + TypeScript API with health endpoint.
5. Create FastAPI processor with health endpoint.
6. Document local setup and service ports.
7. Verify all services run.

Do not implement AI models, geometry reconstruction, database, authentication, Redis/Celery, or DWG support in this first task.

Before installing dependencies, show the proposed commands and explain any significant version choice. If the repository already contains files, do not overwrite them.
