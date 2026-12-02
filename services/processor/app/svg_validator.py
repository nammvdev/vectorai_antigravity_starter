from dataclasses import dataclass
import math
from typing import Any
from xml.etree import ElementTree as ET

SVG_NAMESPACE = "http://www.w3.org/2000/svg"
_ALLOWED_GEOMETRY_TAGS = {"line", "polyline", "polygon"}


class SVGValidationError(ValueError):
    """Raised when an exported SVG document fails XML, structure, or geometry checks."""

    def __init__(self, errors: list[str]) -> None:
        self.errors = errors
        super().__init__("SVG validation failed: " + "; ".join(errors[:5]))


@dataclass(frozen=True)
class SVGValidationResult:
    valid: bool
    entity_count: int
    unique_ids: int
    viewbox: tuple[float, float, float, float]
    errors: list[str]


def _local_tag(tag: str) -> str:
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def _parse_points_attr(raw_points: str) -> list[tuple[float, float]]:
    tokens = raw_points.strip().split()
    if not tokens:
        raise ValueError("empty points attribute")
    points: list[tuple[float, float]] = []
    for token in tokens:
        parts = token.split(",")
        if len(parts) != 2:
            raise ValueError(f"invalid coordinate pair '{token}'")
        x = float(parts[0])
        y = float(parts[1])
        if not (math.isfinite(x) and math.isfinite(y)):
            raise ValueError(f"non-finite coordinate '{token}'")
        points.append((x, y))
    return points


def _svg_to_ir_point(x_svg: float, y_svg: float) -> tuple[float, float]:
    return (0.0 if x_svg == 0.0 else x_svg, 0.0 if y_svg == 0.0 else -y_svg)


def extract_svg_entities_in_ir_coords(svg_text: str) -> dict[str, dict[str, Any]]:
    """Parse exported SVG XML and recover entity geometries back in IR cartesian_y_up coords."""
    root = ET.fromstring(svg_text)
    extracted: dict[str, dict[str, Any]] = {}

    for elem in root.iter():
        tag = _local_tag(elem.tag)
        if tag not in _ALLOWED_GEOMETRY_TAGS:
            continue
        ent_id = elem.attrib.get("data-entity-id") or elem.attrib.get("id")
        if not ent_id:
            continue

        if tag == "line":
            p1 = _svg_to_ir_point(float(elem.attrib["x1"]), float(elem.attrib["y1"]))
            p2 = _svg_to_ir_point(float(elem.attrib["x2"]), float(elem.attrib["y2"]))
            extracted[ent_id] = {
                "type": "line",
                "svg_id": elem.attrib.get("id"),
                "start": [p1[0], p1[1]],
                "end": [p2[0], p2[1]],
            }
        elif tag == "polyline":
            pts_svg = _parse_points_attr(elem.attrib.get("points", ""))
            closed = elem.attrib.get("data-closed") == "true"
            if closed and len(pts_svg) > 1 and pts_svg[0] == pts_svg[-1]:
                pts_svg = pts_svg[:-1]
            pts_ir = [[*_svg_to_ir_point(x, y)] for x, y in pts_svg]
            extracted[ent_id] = {
                "type": "polyline",
                "svg_id": elem.attrib.get("id"),
                "points": pts_ir,
                "closed": closed,
            }
        elif tag == "polygon":
            pts_svg = _parse_points_attr(elem.attrib.get("points", ""))
            pts_ir = [[*_svg_to_ir_point(x, y)] for x, y in pts_svg]
            extracted[ent_id] = {
                "type": "polygon",
                "svg_id": elem.attrib.get("id"),
                "outer_ring": pts_ir,
            }

    return extracted


def validate_svg_document(svg_text: str) -> SVGValidationResult:
    """Parse and validate an exported SVG document for XML validity, namespace, viewBox, and IDs."""
    errors: list[str] = []
    try:
        root = ET.fromstring(svg_text)
    except ET.ParseError as exc:
        raise SVGValidationError([f"Invalid SVG XML: {exc}"]) from exc

    if root.tag != f"{{{SVG_NAMESPACE}}}svg":
        errors.append(
            f"Root element must be <svg> in namespace '{SVG_NAMESPACE}', got '{root.tag}'."
        )

    raw_viewbox = root.attrib.get("viewBox", "")
    vb_parts = raw_viewbox.strip().split()
    parsed_vb = (0.0, 0.0, 0.0, 0.0)
    if len(vb_parts) != 4:
        errors.append(f"Invalid viewBox '{raw_viewbox}': expected 4 numbers.")
    else:
        try:
            vx, vy, vw, vh = (float(p) for p in vb_parts)
            if not all(math.isfinite(v) for v in (vx, vy, vw, vh)):
                errors.append("viewBox contains non-finite numbers.")
            elif vw <= 0 or vh <= 0:
                errors.append(f"viewBox width and height must be positive, got {vw}x{vh}.")
            else:
                parsed_vb = (vx, vy, vw, vh)
        except ValueError:
            errors.append(f"viewBox contains non-numeric values: '{raw_viewbox}'.")

    if not root.attrib.get("width") or not root.attrib.get("height"):
        errors.append("Root <svg> must specify width and height attributes.")

    has_metadata = any(
        _local_tag(child.tag) == "metadata" for child in list(root)
    )
    if not has_metadata:
        errors.append("Root <svg> must include a <metadata> element.")

    # Never allow embedded raster <image> elements to fake vectorization.
    for elem in root.iter():
        if _local_tag(elem.tag) == "image":
            errors.append("SVG must not embed <image> raster elements.")

    seen_ids: set[str] = set()
    entity_count = 0
    for elem in root.iter():
        elem_id = elem.attrib.get("id")
        if elem_id is not None:
            if not elem_id.strip():
                errors.append("Found element with empty id attribute.")
            elif elem_id in seen_ids:
                errors.append(f"Duplicate SVG id '{elem_id}'.")
            seen_ids.add(elem_id)

        tag = _local_tag(elem.tag)
        if tag in _ALLOWED_GEOMETRY_TAGS:
            entity_count += 1
            if not elem_id:
                errors.append(f"<{tag}> entity element is missing required id attribute.")
            if not elem.attrib.get("data-entity-id"):
                errors.append(
                    f"<{tag} id='{elem_id}'> is missing data-entity-id provenance attribute."
                )

            try:
                if tag == "line":
                    coords = [
                        float(elem.attrib["x1"]),
                        float(elem.attrib["y1"]),
                        float(elem.attrib["x2"]),
                        float(elem.attrib["y2"]),
                    ]
                    if not all(math.isfinite(c) for c in coords):
                        errors.append(f"<line id='{elem_id}'> has non-finite coordinates.")
                else:
                    pts = _parse_points_attr(elem.attrib.get("points", ""))
                    min_pts = 3 if tag == "polygon" else 2
                    if len(pts) < min_pts:
                        errors.append(
                            f"<{tag} id='{elem_id}'> requires at least {min_pts} points."
                        )
            except (KeyError, ValueError) as exc:
                errors.append(f"<{tag} id='{elem_id}'> invalid coordinates: {exc}")

    if errors:
        raise SVGValidationError(errors)

    return SVGValidationResult(
        valid=True,
        entity_count=entity_count,
        unique_ids=len(seen_ids),
        viewbox=parsed_vb,
        errors=[],
    )
