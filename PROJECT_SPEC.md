# VectorAI — Project Specification

## 1. Product vision

VectorAI is a human-in-the-loop technical drawing raster/vector conversion application.
It accepts PNG, JPG, scanned PDF, vector PDF, DXF, and (through a conversion adapter) DWG.
The primary output is editable, structured SVG.

Primary product priority: **geometric accuracy over processing speed**.

The system must not rely on a single generative AI model to redraw a drawing. It uses:
- file parsers for native vector formats,
- computer vision for raster line extraction,
- AI models for semantic recognition and OCR,
- a deterministic geometry engine for reconstruction and validation,
- a review UI for user corrections.

The target of 1–2 mm error is a validation goal, not a blanket guarantee. It is only meaningful when the source has a known scale, adequate resolution, and acceptable distortion. Every result must report uncertainty and validation metrics.

## 2. Initial product scope

### Inputs
- PNG, JPG: raster processing pipeline.
- Scanned PDF: render pages to images, then raster pipeline.
- Vector PDF: extract paths, text, and vector primitives where possible.
- DXF: parse native entities directly; do not rasterize and re-recognize.
- DWG: support through a replaceable conversion/SDK adapter, e.g. a supported ODA-based workflow. Do not assume a free native parser.

### Output
- SVG as the first supported export.
- SVG must use structured groups (`<g>`), stable IDs, units, viewBox, and metadata.
- Preserve geometry and source provenance in the internal representation (IR), not only in SVG.
- Future export formats may include DXF/DWG, but are not MVP requirements.

### Drawing domains
Long-term: architecture, structural, MEP, site/planning, mechanical, and general 2D technical drawings.
Do not claim universal recognition in the MVP. Build shared geometry primitives and make semantic recognition domain-specific.

## 3. Architecture

Use a monorepo:

- `apps/web`: Next.js + TypeScript frontend.
- `apps/api`: Node.js + Express + TypeScript application API.
- `services/processor`: Python + FastAPI processing service.
- Background jobs: Celery + Redis when asynchronous processing is introduced.
- Database: PostgreSQL for projects, jobs, metadata, review state.
- File storage: local storage for development; object-storage adapter for production.
- Shared contracts: versioned JSON schema / TypeScript types for API and IR.

Do not introduce every infrastructure dependency on day one. Start with local development and synchronous processing for the first thin vertical slice; introduce queue, database, and object storage when the workflow requires them.

### Responsibilities

**Next.js**
- Upload and project UI.
- Original image preview.
- Raster/vector overlay.
- Calibration UI.
- Review and correction tools.
- Layer visibility and SVG download.

**Express API**
- Project and file metadata.
- Upload orchestration.
- Job creation/status.
- Auth and authorization later.
- Calls Python processor through a well-defined HTTP API.

**Python processor**
- File inspection and parsing.
- Image preprocessing.
- Primitive detection.
- Geometry reconstruction.
- Calibration.
- Validation and confidence.
- SVG export.

**Geometry engine**
- Deterministic operations only where possible.
- Line/circle/arc fitting.
- Endpoint snapping with configurable tolerances.
- Intersection detection.
- Duplicate detection.
- Topology validation.
- Never snap or orthogonalize geometry merely to make it look cleaner without evidence.
- Record every automatic correction and its rationale.

## 4. Processing pipeline

1. Upload and inspect file.
2. Detect file type and page/model space.
3. Route by source:
   - raster image -> preprocessing -> primitive detection
   - scanned PDF -> render -> raster route
   - vector PDF -> vector extraction -> normalization
   - DXF -> native entity parsing -> normalization
   - DWG -> conversion adapter -> DXF/native extraction
4. Normalize all extracted entities into versioned IR.
5. For raster sources, run image preprocessing:
   - orientation and deskew estimation
   - denoising
   - adaptive thresholding where suitable
   - line/edge enhancement
   - region/tile segmentation for large drawings
6. Detect geometric primitives.
7. Run optional semantic recognition and OCR.
8. Reconstruct geometry and infer relationships.
9. Calibrate scale and coordinate transform.
10. Validate geometry and calculate confidence/uncertainty.
11. Present result for human review.
12. Export approved geometry to SVG.

Processing stages should be independently testable and re-runnable. A local edit should not require reprocessing the whole document.

## 5. Coordinate system and accuracy

Canonical geometry unit: millimeter when known; otherwise retain source units or an explicitly marked unknown/local coordinate system.

Coordinate conventions:
- Internal technical coordinates: X right, Y up.
- Raster coordinates: origin top-left, X right, Y down.
- Store explicit transforms between raster, document, and physical coordinates.
- Keep floating-point precision internally; round only for display/export formatting.
- Never infer physical millimeters without a reliable scale source.

Calibration modes:
- Manual two-point calibration.
- Multi-point calibration / least-squares scale estimation.
- Later: OCR dimension-assisted calibration, requiring user confirmation.

If the scan has anisotropic scaling, rotation, perspective, or local paper distortion, use the appropriate transform and report residual error. A single scale factor is not sufficient for all scans.

Separate metrics:
- vector-to-source positional deviation,
- physical dimensional error,
- angle error,
- topology/connectivity errors,
- missed and false geometry,
- confidence/uncertainty.

Do not label a drawing "1–2 mm accurate" based solely on decimal precision.

## 6. Internal Representation (IR)

Create a versioned schema. Suggested entity fields:

```json
{
  "schema_version": "1.0",
  "document": {
    "id": "doc_...",
    "units": "mm",
    "coordinate_system": "cartesian_y_up",
    "width": 10000,
    "height": 8000
  },
  "entities": [
    {
      "id": "entity_...",
      "type": "line",
      "geometry": {
        "start": [100.0, 200.0],
        "end": [500.0, 200.0]
      },
      "layer": "unclassified",
      "source": {
        "method": "raster_detection",
        "region": null
      },
      "confidence": 0.0,
      "review_status": "needs_review",
      "attributes": {}
    }
  ]
}
```

Supported primitive types should be designed for:
- point
- line
- polyline
- circle
- arc
- ellipse
- polygon
- spline
- text
- dimension
- image/reference

Use discriminated schemas per geometry type. Validate input/output. Do not assume all entity types have the same geometry fields.

Suggested review statuses:
- `needs_review`
- `accepted`
- `rejected`
- `manually_edited`

Confidence must be optional/meaningful: native CAD geometry may not have an AI confidence score. Do not fabricate confidence values.

## 7. SVG export requirements

- Valid SVG 1.1 or modern SVG.
- Correct `width`, `height`, and `viewBox`.
- Explicit unit metadata.
- Preserve Y-axis transform intentionally.
- Group by semantic layer using `<g id="...">`.
- Stable entity IDs.
- Preserve source and review metadata where appropriate using `data-*` attributes or `<metadata>`.
- Use paths for supported geometry, but retain semantic grouping.
- Include reference raster as optional hidden/locked layer only when requested.
- Verify exported SVG can be parsed and re-opened.

SVG does not have native CAD layers in the same way as DWG. Represent layers with groups and metadata.

## 8. Human review workflow

The user must be able to:
- compare source raster and vector overlay,
- toggle raster/vector visibility,
- zoom and pan,
- inspect entity type, coordinates, layer, confidence, and source,
- accept/reject detections,
- move endpoints and edit geometry,
- change layer assignment,
- calibrate scale,
- inspect validation warnings,
- export only approved geometry or explicitly export unreviewed geometry with warning.

Never silently apply uncertain corrections.

## 9. MVP roadmap

### MVP 0 — Foundation
- Monorepo and developer setup.
- Next.js shell.
- Express health endpoint.
- FastAPI health endpoint.
- Basic upload and file metadata.
- Shared API/IR contracts.

### MVP 1 — Raster to SVG thin vertical slice
- PNG/JPG upload.
- Preview original raster.
- Basic OpenCV preprocessing.
- Detect simple lines and contours.
- Convert detections into IR.
- Basic SVG generation.
- Download SVG.
- Tests with synthetic ground-truth images.

### MVP 2 — Precision and review
- Manual scale calibration.
- Raster/vector overlay.
- Configurable snapping and line fitting.
- Geometry validation.
- Confidence and warnings.
- Manual corrections.

### MVP 3 — Format expansion
- Scanned PDF rendering.
- Vector PDF extraction.
- DXF native parsing.
- DWG conversion adapter.

### MVP 4 — AI recognition
- Domain-specific segmentation and object detection.
- OCR and dimension recognition.
- Dataset creation and annotation workflow.
- User-confirmed semantic suggestions.

### MVP 5 — Production readiness
- Async job queue.
- PostgreSQL persistence.
- Object storage.
- Authentication and permissions.
- Large drawing tiling.
- Observability, resource limits, security, deployment.

## 10. Engineering rules for the coding agent

1. Work in small, verifiable steps. Do not scaffold the entire future system at once.
2. Before editing, inspect the current repository and existing files.
3. Do not overwrite existing user files without explaining why.
4. Use TypeScript in web/API code and Python type hints in processor code.
5. Add tests for geometry algorithms from the beginning.
6. Prefer deterministic algorithms for geometry; use AI for uncertain recognition tasks.
7. Never claim 1–2 mm accuracy without a measurable test against ground-truth geometry.
8. Keep processing stages modular and independently testable.
9. Validate all file uploads; enforce file size, MIME/type checks, safe filenames, and storage isolation.
10. Do not execute uploaded files or trust embedded scripts/macros.
11. Do not introduce GPU, model training, Celery, Redis, PostgreSQL, or Docker complexity until the current milestone needs it.
12. Document decisions and assumptions in `docs/`.
13. After each milestone, report changed files, commands to run, tests performed, and known limitations.
14. Ask before making a major architectural change.

## 11. First implementation task

Start with **MVP 0 — Foundation**, not AI training.

First inspect the environment and repository. Then:
1. Initialize monorepo folders.
2. Create `apps/web` using Next.js App Router + TypeScript.
3. Create `apps/api` using Express + TypeScript with `/health`.
4. Create `services/processor` using FastAPI with `/health`.
5. Add a root README with setup instructions.
6. Verify each service starts independently.
7. Add a simple integration test or documented curl request from API to processor.

Do not implement authentication, database, Redis, Celery, model training, DWG conversion, or complex geometry yet.
