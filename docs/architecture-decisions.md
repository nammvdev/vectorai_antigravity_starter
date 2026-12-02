# VectorAI — Architecture Decisions (MVP 0 & IR v1.0)

## 1. Monorepo Tooling: npm Workspaces
- **Decision**: Use `npm` workspaces (`apps/*`, `packages/*`) with Node.js `v20.20.0` and `npm` `10.8.2`.
- **Rationale**: `pnpm` and `uv` are not installed on the target development environment. Using native `npm` workspaces requires zero extra global tooling while keeping workspace package linking (`@vectorai/contracts`) deterministic.

## 2. Shared Contracts Package (`packages/contracts`)
- **Decision**: Define shared health check payloads and the versioned IR v1.0 schema (`schemas/ir-v1.0.schema.json` + TypeScript discriminated unions) in `@vectorai/contracts`, with runtime JSON Schema Draft 2020-12 validation via AJV (`@vectorai/contracts/validate`).
- **Rationale**: Enforces a single contract between Express API, Next.js UI, and Python FastAPI processor. Separating the AJV validator under the `@vectorai/contracts/validate` subpath keeps `@vectorai/contracts` free of `node:fs` for browser/Next.js client components.

## 3. IR v1.0 Geometry & Coordinate Conventions

### 3.1 Coordinate System, Origin & Document Bounds
- **Normalized document coordinate system** (`coordinate_system: "cartesian_y_up"`):
  - `+X` points right.
  - `+Y` points up (right-handed 2D Cartesian).
  - Origin `(0, 0)` is the canonical `document_origin` (for native CAD, model-space/WCS `(0, 0)`), **not** assumed to coincide with the bottom-left corner of the drawing.
- **Document bounds (`document.bounds`)**:
  - Defined as `{ min_x, min_y, max_x, max_y }` in `document.units`, with `max_x > min_x` and `max_y > min_y`.
  - Replaces ambiguous `width`/`height` so negative CAD coordinates (e.g., `min_x = -2500`, `min_y = -1200`) and arbitrary CAD origins are preserved faithfully.
- **Document units vs pixel coordinates**:
  - `document.units` (`mm | cm | m | inch | pt | px | unknown`) applies strictly to normalized document geometry and `bounds`.
  - `document.raster_dimensions` (`{ width_px, height_px }`) records the source raster image size in pixel coordinates (top-left origin, `+X` right, `+Y` down) separately from document units.
- **Coordinate transforms & calibration (`document.transforms`, `document.calibration`)**:
  - `transforms.raster_to_document`: discriminated `affine` (2x3 row-major matrix, covering Y-flip, translation, rotation, shear, and anisotropic scaling) or `homography` (3x3 row-major matrix for perspective scans), with optional `residual_error`.
  - `transforms.document_to_physical_mm`: optional transform from document space to physical millimeters when calibrated.
  - `calibration`: records `status` (`uncalibrated | calibrated`), `mode` (`none | two_point | multi_point | ocr_assisted | native_cad`), `confirmed_by_user`, anisotropic scale pairs (`units_per_px`, `mm_per_document_unit`), reference points/measurements, and `residual_error`.

### 3.2 Arc Representation
- **Angle `0°`**: Points along the positive `+X` axis `(1, 0)` relative to `center`.
- **Positive angle direction**: Increases **counterclockwise (CCW)** (`+Y = 90°`, `-X = 180°`, `-Y = 270°`).
- **Sweep direction (`sweep_direction`)**: Required field `"clockwise" | "counterclockwise"` defining travel from `start_angle_deg` to `end_angle_deg`.
- **Minor vs major arcs**: Uniquely determined by the directed angular span:
  - Counterclockwise: $\Delta\theta = ((end - start) \bmod 360 + 360) \bmod 360$.
  - Clockwise: $\Delta\theta = ((start - end) \bmod 360 + 360) \bmod 360$.
  - $\Delta\theta < 180^\circ$ is a minor arc; $\Delta\theta = 180^\circ$ is a semicircle; $\Delta\theta > 180^\circ$ is a major arc. Degenerate $0^\circ / 360^\circ$ arcs are rejected (use `circle` instead).

### 3.3 Source Provenance (`entity.source`)
- `method` is required; all traceability fields are optional/nullable so every pipeline stage records only what it knows:
  - `source_file_id`: identifier of uploaded source file.
  - `page_index`: 0-based page index for multi-page documents (e.g., PDF).
  - `source_entity_handle`: native CAD entity handle/ID (e.g., DXF handle).
  - `region` + `region_coordinate_space` (`raster_px | pdf_page_pt | document`): bounding box `[x_min, y_min, x_max, y_max]` paired explicitly with its coordinate space.
  - `algorithm_name` + `algorithm_version`: detector/parser version metadata.
  - `derived_from`: list of upstream entity IDs when geometry is reconstructed/merged from prior entities.
  - `metadata`: extensible key-value bag while keeping top-level schema `additionalProperties: false`.

### 3.4 Dimension Geometry (`entity.type === "dimension"`)
- Keeps the 11 canonical primitive types unchanged (`point`, `line`, `polyline`, `circle`, `arc`, `ellipse`, `polygon`, `spline`, `text`, `dimension`, `image_reference`).
- `dimension.geometry` uses `dimension_type` as a discriminator across 5 variants, all preserving `text_position`, `display_text`, optional `measured_value`, and optional `units`:
  - `linear`: `start`, `end`, optional `dimension_line_point`, optional `angle_deg`.
  - `aligned`: `start`, `end`, optional `offset_point`.
  - `angular`: `vertex`, `first_arm_point`, `second_arm_point`, optional `arc_point`.
  - `radial`: `center`, `chord_point`, optional `leader_length`.
  - `diameter`: `center`, `first_point`, `second_point`.

## 4. Service Boundaries & Ports
| Service | Stack | Default Port | Responsibility in MVP 0 |
| --- | --- | --- | --- |
| `apps/web` | Next.js 15 (App Router) + React 19 + TypeScript | `3000` | Architecture workbench shell & live health status UI |
| `apps/api` | Node.js + Express 4 + TypeScript (`tsx`) | `4000` | `/health`, `/health/processor` bridge, `/api/contracts/ir` |
| `services/processor` | Python 3.12 + FastAPI + Uvicorn + Pydantic v2 | `8000` | `/health` with explicit capability flags (`ai_models: false`, `geometry_engine: false`) |

## 5. Dependency Version Choices
- **AJV `^8.17.1`** (`ajv/dist/2020.js`): Mature JSON Schema Draft 2020-12 validator for TypeScript/Node ESM contract verification.
- **Next.js `^15.1.6` + React `^19.0.0`**: Current stable Next.js App Router line with built-in TypeScript support and `transpilePackages` for workspace packages.
- **Express `^4.21.2` + `@types/express@^4.17.21`**: LTS Express 4 avoids Express 5 beta/RC ecosystem friction while keeping typed middleware clean.
- **FastAPI `0.115.6` + Pydantic `2.10.4` + Uvicorn `0.34.0`**: Pinned versions in `services/processor/requirements.txt` for reproducible local venv setup on Python 3.12.10.
- **Deferred intentionally**: Database (PostgreSQL), queue (Redis/Celery), auth, OpenCV/geometry engine, AI/OCR models, SVG exporter, and DWG SDK adapters are excluded from MVP 0 / IR review.
