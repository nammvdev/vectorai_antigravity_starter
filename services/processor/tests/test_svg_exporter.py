import math
from typing import Any
from xml.etree import ElementTree as ET

import pytest

from app.ir_validator import IRValidationError
from app.svg_exporter import SVG_NAMESPACE, export_ir_to_svg, ir_point_to_svg, svg_point_to_ir
from app.svg_validator import (
    SVGValidationError,
    extract_svg_entities_in_ir_coords,
    validate_svg_document,
)


def _make_ir(
    *,
    units: str = "mm",
    bounds: dict[str, float] | None = None,
    entities: list[dict[str, Any]] | None = None,
    calibration_status: str = "calibrated",
) -> dict[str, Any]:
    doc_bounds = bounds or {"min_x": 0.0, "min_y": 0.0, "max_x": 500.0, "max_y": 400.0}
    return {
        "schema_version": "1.0",
        "document": {
            "id": "doc_svg_test",
            "units": units,
            "coordinate_system": "cartesian_y_up",
            "coordinate_convention": {
                "axis_x": "right",
                "axis_y": "up",
                "origin": "document_origin",
            },
            "bounds": doc_bounds,
            "calibration": {
                "status": calibration_status,
                "mode": "native_cad" if calibration_status == "calibrated" else "none",
                "confirmed_by_user": calibration_status == "calibrated",
            },
        },
        "entities": entities or [],
    }


def _line_entity(
    ent_id: str,
    start: list[float],
    end: list[float],
    *,
    layer: str = "geometry",
    method: str = "raster_detection",
) -> dict[str, Any]:
    return {
        "id": ent_id,
        "type": "line",
        "geometry": {"start": start, "end": end},
        "layer": layer,
        "source": {
            "method": method,
            "source_file_id": "file_001",
            "algorithm_name": "test_gen",
            "algorithm_version": "1.0.0",
        },
        "confidence": 0.95 if method == "raster_detection" else None,
        "review_status": "needs_review",
        "attributes": {},
    }


def _assert_roundtrip_accuracy(ir_doc: dict[str, Any], svg_text: str, rel_tol: float = 1e-12) -> None:
    recovered = extract_svg_entities_in_ir_coords(svg_text)
    entities = ir_doc["entities"]
    assert len(recovered) == len(entities)

    for entity in entities:
        ent_id = entity["id"]
        assert ent_id in recovered
        rec = recovered[ent_id]
        assert rec["type"] == entity["type"]

        if entity["type"] == "line":
            orig_pts = [entity["geometry"]["start"], entity["geometry"]["end"]]
            rec_pts = [rec["start"], rec["end"]]
        elif entity["type"] == "polyline":
            orig_pts = entity["geometry"]["points"]
            rec_pts = rec["points"]
            assert rec["closed"] == entity["geometry"]["closed"]
        elif entity["type"] == "polygon":
            orig_pts = entity["geometry"]["outer_ring"]
            rec_pts = rec["outer_ring"]
        else:
            raise AssertionError(f"Unexpected entity type {entity['type']}")

        assert len(rec_pts) == len(orig_pts)
        for (ox, oy), (rx, ry) in zip(orig_pts, rec_pts):
            scale = max(1.0, abs(ox), abs(oy))
            err = math.hypot(rx - ox, ry - oy)
            assert err <= scale * rel_tol, f"Roundtrip error {err} exceeded tol for {(ox, oy)} vs {(rx, ry)}"


def test_01_single_line_export_and_roundtrip() -> None:
    ir = _make_ir(entities=[_line_entity("line_1", [25.0, 50.0], [325.0, 50.0])])
    result = export_ir_to_svg(ir)

    assert result.entity_count == 1
    assert result.validation.valid is True
    _assert_roundtrip_accuracy(ir, result.svg)

    root = ET.fromstring(result.svg)
    line_el = root.find(f".//{{{SVG_NAMESPACE}}}line")
    assert line_el is not None
    assert line_el.attrib["y1"] == "-50"
    assert line_el.attrib["y2"] == "-50"


def test_02_multiple_lines_and_03_horizontal_vertical_diagonal() -> None:
    ir = _make_ir(
        entities=[
            _line_entity("h_line", [10.0, 20.0], [210.0, 20.0], layer="axes"),
            _line_entity("v_line", [50.0, 10.0], [50.0, 310.0], layer="axes"),
            _line_entity("d_line", [10.0, 10.0], [310.0, 210.0], layer="diagonals"),
        ]
    )
    result = export_ir_to_svg(ir)

    assert result.entity_count == 3
    _assert_roundtrip_accuracy(ir, result.svg)
    root = ET.fromstring(result.svg)
    groups = root.findall(f"{{{SVG_NAMESPACE}}}g")
    assert [g.attrib["data-layer"] for g in groups] == ["axes", "diagonals"]


def test_04_rectangle_polygon_with_shape_hint() -> None:
    ir = _make_ir(
        entities=[
            {
                "id": "rect_1",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [[40.0, 60.0], [240.0, 60.0], [240.0, 180.0], [40.0, 180.0]]
                },
                "layer": "unclassified",
                "source": {"method": "raster_detection"},
                "confidence": None,
                "review_status": "needs_review",
                "attributes": {"shape_hint": "rectangle", "area_px2": 24000.0},
            }
        ]
    )
    result = export_ir_to_svg(ir)
    _assert_roundtrip_accuracy(ir, result.svg)

    root = ET.fromstring(result.svg)
    poly_el = root.find(f".//{{{SVG_NAMESPACE}}}polygon")
    assert poly_el is not None
    assert poly_el.attrib["data-shape-hint"] == "rectangle"
    assert poly_el.attrib["data-entity-id"] == "rect_1"


def test_05_arbitrary_polygon() -> None:
    ir = _make_ir(
        entities=[
            {
                "id": "poly_pentagon",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [
                        [100.0, 50.0],
                        [220.0, 90.0],
                        [200.0, 220.0],
                        [80.0, 240.0],
                        [30.0, 130.0],
                    ]
                },
                "layer": "slabs",
                "source": {"method": "dxf_native", "source_entity_handle": "4F2"},
                "confidence": null if False else None,
                "review_status": "accepted",
                "attributes": {},
            }
        ]
    )
    result = export_ir_to_svg(ir)
    _assert_roundtrip_accuracy(ir, result.svg)
    root = ET.fromstring(result.svg)
    poly_el = root.find(f".//{{{SVG_NAMESPACE}}}polygon")
    assert poly_el is not None
    assert poly_el.attrib["data-source-handle"] == "4F2"


def test_06_polyline_open_and_closed() -> None:
    ir = _make_ir(
        entities=[
            {
                "id": "pl_open",
                "type": "polyline",
                "geometry": {
                    "points": [[10.0, 10.0], [80.0, 10.0], [80.0, 90.0], [160.0, 90.0]],
                    "closed": False,
                },
                "layer": "routes",
                "source": {"method": "manual_input"},
                "review_status": "accepted",
                "attributes": {},
            },
            {
                "id": "pl_closed",
                "type": "polyline",
                "geometry": {
                    "points": [[200.0, 20.0], [260.0, 20.0], [230.0, 80.0]],
                    "closed": True,
                },
                "layer": "routes",
                "source": {"method": "manual_input"},
                "review_status": "accepted",
                "attributes": {},
            },
        ]
    )
    result = export_ir_to_svg(ir)
    assert result.entity_count == 2
    _assert_roundtrip_accuracy(ir, result.svg)


def test_07_negative_cad_coordinates_and_08_non_origin_bounds() -> None:
    ir = _make_ir(
        units="mm",
        bounds={"min_x": -2500.5, "min_y": -1200.25, "max_x": 7500.5, "max_y": 6800.75},
        entities=[
            _line_entity("neg_line", [-2000.0, -800.5], [1500.25, 2200.75], method="dxf_native"),
            {
                "id": "neg_poly",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [
                        [-500.0, -400.0],
                        [-100.0, -400.0],
                        [-100.0, -100.0],
                        [-500.0, -100.0],
                    ]
                },
                "layer": "cad_negative",
                "source": {"method": "dxf_native"},
                "review_status": "accepted",
                "attributes": {},
            },
        ],
    )
    result = export_ir_to_svg(ir)
    _assert_roundtrip_accuracy(ir, result.svg)

    vx, vy, vw, vh = result.validation.viewbox
    assert math.isclose(vx, -2500.5, rel_tol=1e-12)
    assert math.isclose(vy, -6800.75, rel_tol=1e-12)
    assert math.isclose(vw, 10001.0, rel_tol=1e-12)
    assert math.isclose(vh, 8001.0, rel_tol=1e-12)

    # Also test bounds entirely in positive quadrant not starting at (0, 0).
    shifted_ir = _make_ir(
        units="mm",
        bounds={"min_x": 1000.0, "min_y": 2000.0, "max_x": 3000.0, "max_y": 4500.0},
        entities=[_line_entity("shifted_1", [1200.0, 2200.0], [2800.0, 4100.0], method="dxf_native")],
    )
    shifted_res = export_ir_to_svg(shifted_ir)
    _assert_roundtrip_accuracy(shifted_ir, shifted_res.svg)
    assert shifted_res.validation.viewbox == (1000.0, -4500.0, 2000.0, 2500.0)


@pytest.mark.parametrize(
    ("ir_unit", "cal_status", "expected_w", "expected_h"),
    [
        ("mm", "calibrated", "500mm", "400mm"),
        ("cm", "calibrated", "500cm", "400cm"),
        ("m", "calibrated", "500000mm", "400000mm"),
        ("inch", "calibrated", "500in", "400in"),
        ("pt", "calibrated", "500pt", "400pt"),
        ("px", "uncalibrated", "500px", "400px"),
        ("unknown", "uncalibrated", "500", "400"),
    ],
)
def test_09_document_units_and_uncalibrated_never_assume_mm(
    ir_unit: str,
    cal_status: str,
    expected_w: str,
    expected_h: str,
) -> None:
    ir = _make_ir(
        units=ir_unit,
        calibration_status=cal_status,
        entities=[_line_entity("u_line", [10.0, 10.0], [100.0, 100.0])],
    )
    result = export_ir_to_svg(ir)
    root = ET.fromstring(result.svg)
    assert root.attrib["width"] == expected_w
    assert root.attrib["height"] == expected_h
    assert root.attrib["data-units"] == ir_unit
    assert root.attrib["data-calibration-status"] == cal_status
    if ir_unit in {"px", "unknown"}:
        assert "mm" not in root.attrib["width"]
        assert "mm" not in root.attrib["height"]


def test_10_extreme_small_and_large_coordinates() -> None:
    tiny_ir = _make_ir(
        units="m",
        bounds={"min_x": 0.0, "min_y": 0.0, "max_x": 0.0005, "max_y": 0.0004},
        entities=[
            {
                "id": "tiny_poly",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [
                        [0.0000123456, 0.0000234567],
                        [0.0004567891, 0.0000234567],
                        [0.0004567891, 0.0003456789],
                        [0.0000123456, 0.0003456789],
                    ]
                },
                "layer": "micro",
                "source": {"method": "manual_input"},
                "review_status": "accepted",
                "attributes": {},
            }
        ],
    )
    tiny_res = export_ir_to_svg(tiny_ir)
    _assert_roundtrip_accuracy(tiny_ir, tiny_res.svg, rel_tol=1e-12)

    huge_ir = _make_ir(
        units="mm",
        bounds={"min_x": 1_000_000.0, "min_y": 2_000_000.0, "max_x": 1_500_000.0, "max_y": 2_400_000.0},
        entities=[
            _line_entity(
                "huge_line",
                [1_000_123.456789, 2_000_234.567891],
                [1_499_876.543219, 2_399_765.432109],
                method="dxf_native",
            )
        ],
    )
    huge_res = export_ir_to_svg(huge_ir)
    _assert_roundtrip_accuracy(huge_ir, huge_res.svg, rel_tol=1e-12)


def test_11_invalid_ir_and_12_self_intersecting_polygon_blocked_before_export() -> None:
    invalid_schema_ir = {"schema_version": "1.0", "document": {"id": "broken"}, "entities": []}
    with pytest.raises(IRValidationError):
        export_ir_to_svg(invalid_schema_ir)

    bowtie_ir = _make_ir(
        entities=[
            {
                "id": "bad_bowtie",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [[0.0, 0.0], [100.0, 100.0], [100.0, 0.0], [0.0, 100.0]]
                },
                "layer": "0",
                "source": {"method": "manual_input"},
                "review_status": "needs_review",
                "attributes": {},
            }
        ]
    )
    with pytest.raises(IRValidationError) as exc_info:
        export_ir_to_svg(bowtie_ir)
    assert any("[entity=bad_bowtie]" in msg for msg in exc_info.value.errors)


def test_13_xml_parse_and_14_inverse_point_helper_and_no_embedded_raster() -> None:
    ir = _make_ir(
        entities=[
            _line_entity("e1", [12.3456789, 98.7654321], [234.5678912, 321.1234567]),
        ]
    )
    result = export_ir_to_svg(ir)
    root = ET.fromstring(result.svg)
    assert root.tag == f"{{{SVG_NAMESPACE}}}svg"
    assert root.find(f"{{{SVG_NAMESPACE}}}metadata") is not None
    assert root.findall(f".//{{{SVG_NAMESPACE}}}image") == []

    svg_pt = ir_point_to_svg((12.3456789, 98.7654321))
    assert svg_pt == (12.3456789, -98.7654321)
    assert svg_point_to_ir(svg_pt) == (12.3456789, 98.7654321)

    # SVG validator rejects embedded <image> or duplicate IDs if malformed manually.
    with pytest.raises(SVGValidationError):
        validate_svg_document(
            '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10">'
            "<metadata/><image href='fake.png'/></svg>"
        )


def test_15_unique_svg_ids_even_when_sanitized_names_collide() -> None:
    ir = _make_ir(
        entities=[
            _line_entity("123 line", [10.0, 10.0], [50.0, 10.0]),
            _line_entity("123_line", [10.0, 20.0], [50.0, 20.0]),
            _line_entity("ent_line", [10.0, 30.0], [50.0, 30.0]),
        ]
    )
    result = export_ir_to_svg(ir)
    svg_ids = list(result.svg_id_map.values())
    assert len(svg_ids) == 3
    assert len(set(svg_ids)) == 3
    assert result.validation.unique_ids >= 4  # 1 layer group + 3 entities
    _assert_roundtrip_accuracy(ir, result.svg)
