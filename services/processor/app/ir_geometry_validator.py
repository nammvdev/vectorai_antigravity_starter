from dataclasses import dataclass
import math
from typing import Any

from app.contour_detector import is_simple_polygon


@dataclass(frozen=True)
class GeometryIssue:
    entity_id: str | None
    field: str
    message: str

    def format(self) -> str:
        prefix = f"[entity={self.entity_id}] " if self.entity_id else ""
        return f"{prefix}{self.field}: {self.message}"


def _check_finite_numbers(
    value: Any,
    field_path: str,
    entity_id: str | None,
    issues: list[GeometryIssue],
) -> None:
    if isinstance(value, bool):
        return
    if isinstance(value, (int, float)):
        if not math.isfinite(float(value)):
            issues.append(
                GeometryIssue(
                    entity_id=entity_id,
                    field=field_path,
                    message=f"non-finite numeric value ({value})",
                )
            )
        return
    if isinstance(value, list):
        for idx, item in enumerate(value):
            _check_finite_numbers(item, f"{field_path}/{idx}", entity_id, issues)
    elif isinstance(value, dict):
        for key, item in value.items():
            child_entity_id = entity_id
            if field_path == "/entities" and isinstance(item, dict) and isinstance(item.get("id"), str):
                child_entity_id = item["id"]
            _check_finite_numbers(item, f"{field_path}/{key}", child_entity_id, issues)


def _polygon_signed_area(vertices: list[tuple[float, float]]) -> float:
    n = len(vertices)
    area2 = 0.0
    for i in range(n):
        x1, y1 = vertices[i]
        x2, y2 = vertices[(i + 1) % n]
        area2 += x1 * y2 - x2 * y1
    return 0.5 * area2


def _validate_ring(
    ring: list[tuple[float, float]],
    ent_id: str,
    field_path: str,
    issues: list[GeometryIssue],
    label: str,
) -> None:
    if len(ring) < 3:
        issues.append(
            GeometryIssue(
                entity_id=ent_id,
                field=field_path,
                message=f"{label} must have at least 3 vertices",
            )
        )
        return
    xs = [p[0] for p in ring]
    ys = [p[1] for p in ring]
    span = max(max(xs) - min(xs), max(ys) - min(ys), 1e-12)
    tol = span * 1e-9
    if not is_simple_polygon(ring, min_edge_length=tol, eps=tol):
        issues.append(
            GeometryIssue(
                entity_id=ent_id,
                field=field_path,
                message=f"{label} must not self-intersect or contain zero-length edges",
            )
        )
    elif abs(_polygon_signed_area(ring)) <= (span * span) * 1e-12:
        issues.append(
            GeometryIssue(
                entity_id=ent_id,
                field=field_path,
                message=f"{label} has zero area (collinear vertices)",
            )
        )


def validate_ir_geometry(document: dict[str, Any]) -> list[GeometryIssue]:
    """Validate geometric invariants and coordinate sanity of an IR v1.0 document."""
    issues: list[GeometryIssue] = []

    # Check finite numbers across document header and per entity (preserving entity_id context).
    doc_section = document.get("document")
    if isinstance(doc_section, dict):
        _check_finite_numbers(doc_section, "/document", None, issues)

    entities = document.get("entities")
    if isinstance(entities, list):
        for idx, entity in enumerate(entities):
            ent_id = (
                entity.get("id")
                if isinstance(entity, dict) and isinstance(entity.get("id"), str)
                else f"index_{idx}"
            )
            _check_finite_numbers(entity, f"/entities/{idx}", ent_id, issues)

    if issues:
        return issues

    if isinstance(doc_section, dict):
        bounds = doc_section.get("bounds")
        if isinstance(bounds, dict):
            min_x = bounds.get("min_x")
            max_x = bounds.get("max_x")
            min_y = bounds.get("min_y")
            max_y = bounds.get("max_y")
            if isinstance(min_x, (int, float)) and isinstance(max_x, (int, float)):
                if float(max_x) <= float(min_x):
                    issues.append(
                        GeometryIssue(
                            entity_id=None,
                            field="/document/bounds/max_x",
                            message=f"max_x ({max_x}) must be strictly greater than min_x ({min_x})",
                        )
                    )
            if isinstance(min_y, (int, float)) and isinstance(max_y, (int, float)):
                if float(max_y) <= float(min_y):
                    issues.append(
                        GeometryIssue(
                            entity_id=None,
                            field="/document/bounds/max_y",
                            message=f"max_y ({max_y}) must be strictly greater than min_y ({min_y})",
                        )
                    )

    if not isinstance(entities, list):
        return issues

    seen_ids: set[str] = set()
    for idx, entity in enumerate(entities):
        if not isinstance(entity, dict):
            continue
        ent_id = entity.get("id") if isinstance(entity.get("id"), str) else f"index_{idx}"
        if ent_id in seen_ids:
            issues.append(
                GeometryIssue(
                    entity_id=ent_id,
                    field=f"/entities/{idx}/id",
                    message=f"duplicate entity id '{ent_id}'",
                )
            )
        seen_ids.add(ent_id)

        etype = entity.get("type")
        geom = entity.get("geometry")
        if not isinstance(geom, dict):
            continue

        if etype == "polygon":
            raw_ring = geom.get("outer_ring")
            if isinstance(raw_ring, list):
                ring = [(float(p[0]), float(p[1])) for p in raw_ring]
                _validate_ring(
                    ring,
                    ent_id,
                    f"/entities/{idx}/geometry/outer_ring",
                    issues,
                    "polygon outer_ring",
                )

            raw_holes = geom.get("holes")
            if isinstance(raw_holes, list):
                for h_idx, raw_hole in enumerate(raw_holes):
                    hole = [(float(p[0]), float(p[1])) for p in raw_hole]
                    _validate_ring(
                        hole,
                        ent_id,
                        f"/entities/{idx}/geometry/holes/{h_idx}",
                        issues,
                        "polygon hole",
                    )

        elif etype == "arc":
            start = geom.get("start_angle_deg")
            end = geom.get("end_angle_deg")
            if isinstance(start, (int, float)) and isinstance(end, (int, float)):
                delta = ((float(end) - float(start)) % 360.0 + 360.0) % 360.0
                if delta == 0.0:
                    issues.append(
                        GeometryIssue(
                            entity_id=ent_id,
                            field=f"/entities/{idx}/geometry",
                            message="arc must have non-zero sweep (use circle for full 360°)",
                        )
                    )

    return issues
