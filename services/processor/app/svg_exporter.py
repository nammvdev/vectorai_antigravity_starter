from dataclasses import dataclass
import json
import re
from typing import Any
from xml.etree import ElementTree as ET

from app.ir_validator import validate_ir_document
from app.svg_validator import SVGValidationResult, validate_svg_document

SVG_NAMESPACE = "http://www.w3.org/2000/svg"
VECTORAI_NAMESPACE = "https://vectorai.local/ns/svg"

_UNIT_TO_SVG_SUFFIX: dict[str, tuple[float, str]] = {
    "mm": (1.0, "mm"),
    "cm": (1.0, "cm"),
    "inch": (1.0, "in"),
    "pt": (1.0, "pt"),
    "px": (1.0, "px"),
    "m": (1000.0, "mm"),
    "unknown": (1.0, ""),
}


@dataclass(frozen=True)
class SVGExportConfig:
    """Configuration for exporting validated IR v1.0 documents to SVG."""

    stroke_color: str = "#111827"
    stroke_width_px: float = 1.5
    use_non_scaling_stroke: bool = True
    xml_declaration: bool = True


@dataclass(frozen=True)
class SVGExportResult:
    svg: str
    entity_count: int
    svg_id_map: dict[str, str]
    viewbox: str
    validation: SVGValidationResult


def ir_point_to_svg(point: tuple[float, float] | list[float]) -> tuple[float, float]:
    """Map IR v1.0 cartesian_y_up (x, y) to SVG (+X right, +Y down) via exact Y negation."""
    x_ir = float(point[0])
    y_ir = float(point[1])
    y_svg = 0.0 if y_ir == 0.0 else -y_ir
    return (0.0 if x_ir == 0.0 else x_ir, y_svg)


def svg_point_to_ir(point: tuple[float, float] | list[float]) -> tuple[float, float]:
    """Exact inverse of `ir_point_to_svg`: map SVG (x, y) back to IR cartesian_y_up."""
    x_svg = float(point[0])
    y_svg = float(point[1])
    y_ir = 0.0 if y_svg == 0.0 else -y_svg
    return (0.0 if x_svg == 0.0 else x_svg, y_ir)


def _format_coord(value: float) -> str:
    """Format coordinate with 15 significant digits without excessive rounding."""
    normalized = 0.0 if abs(value) == 0.0 else float(value)
    return f"{normalized:.15g}"


def _format_css_length(value: float, suffix: str) -> str:
    """Format fixed-decimal CSS length for <svg width/height> attributes."""
    normalized = 0.0 if abs(value) == 0.0 else float(value)
    if abs(normalized) >= 1e-6:
        text = f"{normalized:.8f}".rstrip("0").rstrip(".")
    else:
        text = f"{normalized:.12f}".rstrip("0").rstrip(".")
    if not text or text == "-0":
        text = "0"
    return f"{text}{suffix}"


def _format_points(points_ir: list[list[float]] | list[tuple[float, float]]) -> str:
    formatted: list[str] = []
    for pt in points_ir:
        sx, sy = ir_point_to_svg(pt)
        formatted.append(f"{_format_coord(sx)},{_format_coord(sy)}")
    return " ".join(formatted)


def _sanitize_xml_id(raw_id: str, prefix: str, used_ids: set[str]) -> str:
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", raw_id.strip())
    if not cleaned:
        cleaned = prefix
    if not re.match(r"^[A-Za-z_]", cleaned):
        cleaned = f"{prefix}_{cleaned}"

    candidate = cleaned
    suffix = 2
    while candidate in used_ids:
        candidate = f"{cleaned}_{suffix}"
        suffix += 1
    used_ids.add(candidate)
    return candidate


def _attach_provenance(
    element: ET.Element,
    entity: dict[str, Any],
) -> None:
    source = entity["source"]
    element.set("data-entity-id", str(entity["id"]))
    element.set("data-entity-type", str(entity["type"]))
    element.set("data-review-status", str(entity["review_status"]))
    element.set("data-source-method", str(source["method"]))

    if source.get("source_file_id"):
        element.set("data-source-file-id", str(source["source_file_id"]))
    if source.get("page_index") is not None:
        element.set("data-page-index", str(source["page_index"]))
    if source.get("source_entity_handle"):
        element.set("data-source-handle", str(source["source_entity_handle"]))
    if source.get("algorithm_name"):
        element.set("data-algorithm", str(source["algorithm_name"]))
    if source.get("algorithm_version"):
        element.set("data-algorithm-version", str(source["algorithm_version"]))
    if source.get("region") is not None:
        element.set("data-region", ",".join(_format_coord(float(v)) for v in source["region"]))
    if source.get("region_coordinate_space"):
        element.set("data-region-space", str(source["region_coordinate_space"]))
    if entity.get("confidence") is not None:
        element.set("data-confidence", _format_coord(float(entity["confidence"])))

    attrs = entity.get("attributes") or {}
    if isinstance(attrs, dict) and attrs.get("shape_hint"):
        element.set("data-shape-hint", str(attrs["shape_hint"]))

    meta = ET.SubElement(element, f"{{{SVG_NAMESPACE}}}metadata")
    prov = ET.SubElement(meta, f"{{{VECTORAI_NAMESPACE}}}source")
    prov.text = json.dumps(source, ensure_ascii=False, separators=(",", ":"))


def _apply_stroke_style(element: ET.Element, cfg: SVGExportConfig, stroke_width: float) -> None:
    element.set("fill", "none")
    element.set("stroke", cfg.stroke_color)
    element.set("stroke-width", _format_coord(stroke_width))
    element.set("stroke-linecap", "round")
    element.set("stroke-linejoin", "round")
    if cfg.use_non_scaling_stroke:
        element.set("vector-effect", "non-scaling-stroke")


def export_ir_to_svg(
    ir_document: dict[str, Any],
    *,
    config: SVGExportConfig | None = None,
) -> SVGExportResult:
    """Validate an IR v1.0 document and export vector geometry to structured SVG XML."""
    cfg = config or SVGExportConfig()
    validate_ir_document(ir_document)

    doc = ir_document["document"]
    bounds = doc["bounds"]
    min_x = float(bounds["min_x"])
    min_y = float(bounds["min_y"])
    max_x = float(bounds["max_x"])
    max_y = float(bounds["max_y"])
    doc_width = max_x - min_x
    doc_height = max_y - min_y

    units = str(doc["units"])
    unit_scale, unit_suffix = _UNIT_TO_SVG_SUFFIX.get(units, (1.0, ""))
    svg_width_attr = _format_css_length(doc_width * unit_scale, unit_suffix)
    svg_height_attr = _format_css_length(doc_height * unit_scale, unit_suffix)

    vb_min_y = 0.0 if max_y == 0.0 else -max_y
    viewbox = (
        f"{_format_coord(min_x)} {_format_coord(vb_min_y)} "
        f"{_format_coord(doc_width)} {_format_coord(doc_height)}"
    )

    calibration = doc.get("calibration") or {}
    cal_status = str(calibration.get("status", "uncalibrated"))
    cal_mode = str(calibration.get("mode", "none"))
    confirmed_by_user = bool(calibration.get("confirmed_by_user", False))

    ET.register_namespace("", SVG_NAMESPACE)
    ET.register_namespace("vectorai", VECTORAI_NAMESPACE)

    svg_root = ET.Element(
        f"{{{SVG_NAMESPACE}}}svg",
        {
            "version": "1.1",
            "width": svg_width_attr,
            "height": svg_height_attr,
            "viewBox": viewbox,
            "preserveAspectRatio": "xMidYMid meet",
            "data-schema-version": str(ir_document["schema_version"]),
            "data-document-id": str(doc["id"]),
            "data-units": units,
            "data-coordinate-system": str(doc["coordinate_system"]),
            "data-y-transform": "negate",
            "data-calibration-status": cal_status,
        },
    )

    doc_meta = ET.SubElement(svg_root, f"{{{SVG_NAMESPACE}}}metadata")
    vec_meta = ET.SubElement(
        doc_meta,
        f"{{{VECTORAI_NAMESPACE}}}document",
        {
            "schema-version": str(ir_document["schema_version"]),
            "document-id": str(doc["id"]),
            "units": units,
            "coordinate-system": str(doc["coordinate_system"]),
            "y-transform": "negate",
            "min-x": _format_coord(min_x),
            "min-y": _format_coord(min_y),
            "max-x": _format_coord(max_x),
            "max-y": _format_coord(max_y),
            "calibration-status": cal_status,
            "calibration-mode": cal_mode,
            "confirmed-by-user": str(confirmed_by_user).lower(),
        },
    )
    if calibration:
        cal_el = ET.SubElement(vec_meta, f"{{{VECTORAI_NAMESPACE}}}calibration")
        cal_el.text = json.dumps(calibration, ensure_ascii=False, separators=(",", ":"))

    stroke_width = (
        cfg.stroke_width_px
        if cfg.use_non_scaling_stroke
        else max(doc_width, doc_height) * 0.002
    )

    used_ids: set[str] = set()
    layer_groups: dict[str, ET.Element] = {}
    svg_id_map: dict[str, str] = {}

    for entity in ir_document.get("entities", []):
        layer_name = str(entity["layer"])
        if layer_name not in layer_groups:
            layer_svg_id = _sanitize_xml_id(f"layer_{layer_name}", "layer", used_ids)
            group_el = ET.SubElement(
                svg_root,
                f"{{{SVG_NAMESPACE}}}g",
                {
                    "id": layer_svg_id,
                    "data-layer": layer_name,
                },
            )
            layer_groups[layer_name] = group_el
        else:
            group_el = layer_groups[layer_name]

        ent_id = str(entity["id"])
        svg_id = _sanitize_xml_id(ent_id, "ent", used_ids)
        svg_id_map[ent_id] = svg_id
        etype = entity["type"]
        geom = entity["geometry"]

        if etype == "line":
            x1, y1 = ir_point_to_svg(geom["start"])
            x2, y2 = ir_point_to_svg(geom["end"])
            el = ET.SubElement(
                group_el,
                f"{{{SVG_NAMESPACE}}}line",
                {
                    "id": svg_id,
                    "x1": _format_coord(x1),
                    "y1": _format_coord(y1),
                    "x2": _format_coord(x2),
                    "y2": _format_coord(y2),
                },
            )
        elif etype == "polyline":
            pts = list(geom["points"])
            closed = bool(geom["closed"])
            render_pts = pts + [pts[0]] if closed and pts else pts
            el = ET.SubElement(
                group_el,
                f"{{{SVG_NAMESPACE}}}polyline",
                {
                    "id": svg_id,
                    "points": _format_points(render_pts),
                    "data-closed": str(closed).lower(),
                },
            )
        elif etype == "polygon":
            outer_ring = list(geom["outer_ring"])
            el = ET.SubElement(
                group_el,
                f"{{{SVG_NAMESPACE}}}polygon",
                {
                    "id": svg_id,
                    "points": _format_points(outer_ring),
                },
            )
        else:
            raise ValueError(
                f"Unsupported IR entity type '{etype}' for entity '{ent_id}' in SVG exporter."
            )

        _apply_stroke_style(el, cfg, stroke_width)
        _attach_provenance(el, entity)

    ET.indent(svg_root, space="  ")
    xml_body = ET.tostring(svg_root, encoding="unicode")
    svg_text = (
        f'<?xml version="1.0" encoding="UTF-8"?>\n{xml_body}\n'
        if cfg.xml_declaration
        else f"{xml_body}\n"
    )

    validation = validate_svg_document(svg_text)
    return SVGExportResult(
        svg=svg_text,
        entity_count=len(svg_id_map),
        svg_id_map=svg_id_map,
        viewbox=viewbox,
        validation=validation,
    )
