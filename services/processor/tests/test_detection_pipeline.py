import math
from typing import Any

import cv2
import numpy as np
import pytest

from app.coordinate_mapper import RasterToDocumentMapper
from app.detection_config import DetectionPipelineConfig
from app.detection_pipeline import DetectionPipelineResult, run_detection_pipeline
from app.image_loader import LoadedImage, load_and_validate_image
from app.ir_generator import generate_ir_document
from app.ir_validator import IRValidationError, validate_ir_document
from app.primitive_classifier import ClassifiedPolyline, classify_primitives


def _encode_png_to_loaded(image: np.ndarray, filename: str = "synthetic.png") -> LoadedImage:
    ok, buf = cv2.imencode(".png", image)
    assert ok
    return load_and_validate_image(buf.tobytes(), filename=filename, declared_mime="image/png")


def _assert_all_coords_finite(ir_doc: dict[str, Any]) -> None:
    def _walk(obj: Any) -> None:
        if isinstance(obj, bool):
            return
        if isinstance(obj, (int, float)):
            assert math.isfinite(float(obj)), f"Non-finite value found: {obj}"
        elif isinstance(obj, list):
            for item in obj:
                _walk(item)
        elif isinstance(obj, dict):
            for val in obj.values():
                _walk(val)

    _walk(ir_doc)


def _assert_common_ir_invariants(result: DetectionPipelineResult, width: int, height: int) -> None:
    ir = result.ir_document
    assert result.validation.valid is True
    assert ir["schema_version"] == "1.0"
    assert ir["document"]["units"] == "px"
    assert ir["document"]["coordinate_system"] == "cartesian_y_up"
    assert ir["document"]["bounds"] == {
        "min_x": 0.0,
        "min_y": 0.0,
        "max_x": float(width),
        "max_y": float(height),
    }
    assert ir["document"]["raster_dimensions"] == {
        "width_px": width,
        "height_px": height,
    }
    assert ir["document"]["calibration"]["status"] == "uncalibrated"
    assert ir["document"]["calibration"]["mm_per_document_unit"] is None
    assert ir["document"]["transforms"]["document_to_physical_mm"] is None
    _assert_all_coords_finite(ir)

    # Every entity must pass re-validation and contain valid provenance.
    assert validate_ir_document(ir).valid is True
    for entity in ir["entities"]:
        assert entity["source"]["method"] == "raster_detection"
        assert entity["source"]["region_coordinate_space"] == "raster_px"
        assert len(entity["source"]["region"]) == 4


def _assert_no_duplicate_lines(entities: list[dict[str, Any]], tol_px: float = 5.0) -> None:
    lines = [e for e in entities if e["type"] == "line"]
    for i in range(len(lines)):
        a1 = tuple(lines[i]["geometry"]["start"])
        a2 = tuple(lines[i]["geometry"]["end"])
        for j in range(i + 1, len(lines)):
            b1 = tuple(lines[j]["geometry"]["start"])
            b2 = tuple(lines[j]["geometry"]["end"])
            same_dir = math.hypot(a1[0] - b1[0], a1[1] - b1[1]) <= tol_px and math.hypot(a2[0] - b2[0], a2[1] - b2[1]) <= tol_px
            flip_dir = math.hypot(a1[0] - b2[0], a1[1] - b2[1]) <= tol_px and math.hypot(a2[0] - b1[0], a2[1] - b1[1]) <= tol_px
            assert not (same_dir or flip_dir), f"Duplicate lines detected: {lines[i]} vs {lines[j]}"


def _line_endpoints_in_original_raster(
    result: DetectionPipelineResult,
    entity: dict[str, Any],
) -> tuple[tuple[float, float], tuple[float, float]]:
    p1 = result.mapper.document_to_original(entity["geometry"]["start"])
    p2 = result.mapper.document_to_original(entity["geometry"]["end"])
    return p1, p2


def _assert_line_endpoints_close(
    got: tuple[tuple[float, float], tuple[float, float]],
    expected: tuple[tuple[float, float], tuple[float, float]],
    tol_px: float,
) -> None:
    g1, g2 = got
    e1, e2 = expected
    direct = max(math.hypot(g1[0] - e1[0], g1[1] - e1[1]), math.hypot(g2[0] - e2[0], g2[1] - e2[1]))
    flipped = max(math.hypot(g1[0] - e2[0], g1[1] - e2[1]), math.hypot(g2[0] - e1[0], g2[1] - e1[1]))
    assert min(direct, flipped) <= tol_px, f"Line endpoints {got} differ from {expected} beyond {tol_px}px"


def _line_length(p1: tuple[float, float], p2: tuple[float, float]) -> float:
    return math.hypot(p2[0] - p1[0], p2[1] - p1[1])


def _undirected_angle_deg(p1: tuple[float, float], p2: tuple[float, float]) -> float:
    return math.degrees(math.atan2(p2[1] - p1[1], p2[0] - p1[0])) % 180.0


def _angle_diff_deg(a: float, b: float) -> float:
    d = abs(a - b) % 180.0
    return min(d, 180.0 - d)


def test_01_single_horizontal_line() -> None:
    w, h = 320, 200
    gt_start, gt_end = (40, 80), (280, 80)
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.line(img, gt_start, gt_end, (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "line"
    _assert_no_duplicate_lines(entities)

    p1, p2 = _line_endpoints_in_original_raster(result, entities[0])
    _assert_line_endpoints_close((p1, p2), (gt_start, gt_end), 3.0)
    assert abs(_line_length(p1, p2) - 240.0) <= 4.0
    assert _angle_diff_deg(_undirected_angle_deg(p1, p2), 0.0) <= 1.5


def test_02_single_vertical_line() -> None:
    w, h = 200, 320
    gt_start, gt_end = (110, 30), (110, 290)
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.line(img, gt_start, gt_end, (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "line"
    _assert_no_duplicate_lines(entities)

    p1, p2 = _line_endpoints_in_original_raster(result, entities[0])
    _assert_line_endpoints_close((p1, p2), (gt_start, gt_end), 3.0)
    assert abs(_line_length(p1, p2) - 260.0) <= 4.0
    assert _angle_diff_deg(_undirected_angle_deg(p1, p2), 90.0) <= 1.5


def test_03_single_diagonal_line() -> None:
    w, h = 320, 260
    gt_start, gt_end = (50, 40), (250, 200)
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.line(img, gt_start, gt_end, (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)
    assert result.preprocessing.deskew_transform.applied is False

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "line"
    _assert_no_duplicate_lines(entities)

    p1, p2 = _line_endpoints_in_original_raster(result, entities[0])
    _assert_line_endpoints_close((p1, p2), (gt_start, gt_end), 4.0)
    gt_len = math.hypot(200.0, 160.0)
    gt_ang = _undirected_angle_deg(gt_start, gt_end)
    assert abs(_line_length(p1, p2) - gt_len) <= 5.0
    assert _angle_diff_deg(_undirected_angle_deg(p1, p2), gt_ang) <= 2.0


def test_04_rectangle() -> None:
    w, h = 360, 240
    gt_corners = [(60.0, 50.0), (280.0, 50.0), (280.0, 180.0), (60.0, 180.0)]
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.rectangle(img, (60, 50), (280, 180), (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "polygon"
    assert entities[0]["attributes"]["shape_hint"] == "rectangle"

    ring_orig = [result.mapper.document_to_original(pt) for pt in entities[0]["geometry"]["outer_ring"]]
    assert len(ring_orig) == 4
    for gt_corner in gt_corners:
        min_dist = min(math.hypot(v[0] - gt_corner[0], v[1] - gt_corner[1]) for v in ring_orig)
        assert min_dist <= 3.0, f"Corner {gt_corner} missed in {ring_orig}"


def test_05_two_intersecting_lines() -> None:
    w, h = 280, 280
    gt_a = ((40.0, 40.0), (240.0, 240.0))
    gt_b = ((40.0, 240.0), (240.0, 40.0))
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.line(img, (40, 40), (240, 240), (0, 0, 0), 2)
    cv2.line(img, (40, 240), (240, 40), (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 2
    assert all(e["type"] == "line" for e in entities)
    _assert_no_duplicate_lines(entities)

    detected_pairs = [_line_endpoints_in_original_raster(result, e) for e in entities]
    for gt_p1, gt_p2 in (gt_a, gt_b):
        gt_sorted = (gt_p1, gt_p2) if gt_p1 <= gt_p2 else (gt_p2, gt_p1)
        assert any(
            math.hypot(d[0][0] - gt_sorted[0][0], d[0][1] - gt_sorted[0][1]) <= 4.0
            and math.hypot(d[1][0] - gt_sorted[1][0], d[1][1] - gt_sorted[1][1]) <= 4.0
            for d in detected_pairs
        ), f"Expected intersecting line {gt_sorted} not matched in {detected_pairs}"


def test_06_multiple_parallel_lines() -> None:
    w, h = 360, 260
    ys = [50, 100, 150, 200]
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    for y in ys:
        cv2.line(img, (40, y), (320, y), (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == len(ys)
    assert all(e["type"] == "line" for e in entities)
    _assert_no_duplicate_lines(entities)

    detected_ys = sorted(
        0.5 * (
            result.mapper.document_to_original(e["geometry"]["start"])[1]
            + result.mapper.document_to_original(e["geometry"]["end"])[1]
        )
        for e in entities
    )
    for expected_y, got_y in zip(ys, detected_ys):
        assert abs(got_y - expected_y) <= 2.5


def test_07_rectangle_with_mild_noise() -> None:
    rng = np.random.default_rng(123)
    w, h = 360, 240
    gt_corners = [(70.0, 50.0), (290.0, 50.0), (290.0, 190.0), (70.0, 190.0)]
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.rectangle(img, (70, 50), (290, 190), (0, 0, 0), 2)

    # Mild salt-and-pepper noise dots across the drawing.
    noise_ys = rng.integers(0, h, size=180)
    noise_xs = rng.integers(0, w, size=180)
    img[noise_ys, noise_xs] = 0

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "polygon"
    assert entities[0]["attributes"]["shape_hint"] == "rectangle"

    ring_orig = [result.mapper.document_to_original(pt) for pt in entities[0]["geometry"]["outer_ring"]]
    assert len(ring_orig) == 4
    for gt_corner in gt_corners:
        min_dist = min(math.hypot(v[0] - gt_corner[0], v[1] - gt_corner[1]) for v in ring_orig)
        assert min_dist <= 3.5


def test_08_geometry_near_image_borders() -> None:
    w, h = 280, 180
    gt_corners = [(3.0, 3.0), (276.0, 3.0), (276.0, 176.0), (3.0, 176.0)]
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.rectangle(img, (3, 3), (276, 176), (0, 0, 0), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "polygon"

    ring_orig = [result.mapper.document_to_original(pt) for pt in entities[0]["geometry"]["outer_ring"]]
    assert len(ring_orig) == 4
    for gt_corner in gt_corners:
        min_dist = min(math.hypot(v[0] - gt_corner[0], v[1] - gt_corner[1]) for v in ring_orig)
        assert min_dist <= 3.0


def test_09_dark_background_with_bright_strokes() -> None:
    w, h = 320, 220
    gt_start, gt_end = (40, 110), (280, 110)
    img = np.zeros((h, w, 3), dtype=np.uint8)
    cv2.line(img, gt_start, gt_end, (255, 255, 255), 2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)
    assert result.preprocessing.light_background_detected is False

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "line"
    p1, p2 = _line_endpoints_in_original_raster(result, entities[0])
    _assert_line_endpoints_close((p1, p2), (gt_start, gt_end), 3.0)


def test_10_empty_image_with_no_valid_geometry() -> None:
    w, h = 240, 180
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    # Isolated tiny 2x2 dot below minimum geometry thresholds.
    img[90:92, 120:122] = 0

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)
    assert result.ir_document["entities"] == []


def test_11_tilted_rectangle_maps_back_to_original_tilted_raster_coordinates() -> None:
    w, h = 400, 300
    angle_rad = np.deg2rad(4.0)
    dx = 260.0
    dy = 130.0
    c1 = (70.0, 80.0)
    c2 = (c1[0] + dx * math.cos(angle_rad), c1[1] + dx * math.sin(angle_rad))
    c3 = (c2[0] - dy * math.sin(angle_rad), c2[1] + dy * math.cos(angle_rad))
    c4 = (c1[0] - dy * math.sin(angle_rad), c1[1] + dy * math.cos(angle_rad))
    gt_corners = [c1, c2, c3, c4]

    img = np.full((h, w, 3), 255, dtype=np.uint8)
    pts = np.array([[int(round(x)), int(round(y))] for x, y in gt_corners], dtype=np.int32)
    cv2.polylines(img, [pts], isClosed=True, color=(0, 0, 0), thickness=2)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)
    assert result.preprocessing.deskew_transform.applied is True
    assert result.preprocessing.deskew_transform.canvas_expanded is True

    entities = result.ir_document["entities"]
    assert len(entities) == 1
    assert entities[0]["type"] == "polygon"
    assert entities[0]["source"]["metadata"]["deskew_applied"] is True

    # Recover original tilted raster coordinates from IR cartesian_y_up vertices.
    ring_orig = [result.mapper.document_to_original(pt) for pt in entities[0]["geometry"]["outer_ring"]]
    assert len(ring_orig) == 4
    for gt_corner in gt_corners:
        min_dist = min(math.hypot(v[0] - gt_corner[0], v[1] - gt_corner[1]) for v in ring_orig)
        assert min_dist <= 4.5, f"Tilted corner {gt_corner} mapped back poorly: {ring_orig}"


def test_12_polyline_ir_generation_and_validator_rejects_invalid_documents() -> None:
    w, h = 200, 150
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    loaded = _encode_png_to_loaded(img)
    from app.preprocessing import preprocess_image

    prep = preprocess_image(loaded.image_bgr)
    mapper = RasterToDocumentMapper(w, h, prep)
    primitives = classify_primitives(
        [],
        [],
        polylines=[ClassifiedPolyline(points=[(10.0, 20.0), (80.0, 20.0), (80.0, 90.0)], closed=False)],
    )
    ir = generate_ir_document(
        loaded_image=loaded,
        primitives=primitives,
        mapper=mapper,
        config=DetectionPipelineConfig(),
    )
    assert validate_ir_document(ir).valid is True
    assert ir["entities"][0]["type"] == "polyline"
    assert ir["entities"][0]["geometry"]["points"] == [[10.0, 130.0], [80.0, 130.0], [80.0, 60.0]]

    # Validator rejects NaN coordinates, invalid bounds, and self-intersecting polygons.
    bad_nan = generate_ir_document(
        loaded_image=loaded,
        primitives=primitives,
        mapper=mapper,
        config=DetectionPipelineConfig(),
    )
    bad_nan["entities"][0]["geometry"]["points"][0][0] = float("nan")
    with pytest.raises(IRValidationError) as nan_err:
        validate_ir_document(bad_nan)
    assert any("non-finite" in msg for msg in nan_err.value.errors)

    bad_poly = generate_ir_document(
        loaded_image=loaded,
        primitives=classify_primitives([], []),
        mapper=mapper,
        config=DetectionPipelineConfig(),
    )
    bad_poly["entities"] = [
        {
            "id": "entity_0001",
            "type": "polygon",
            "geometry": {
                "outer_ring": [[0.0, 0.0], [100.0, 100.0], [100.0, 0.0], [0.0, 100.0]],
            },
            "layer": "unclassified",
            "source": {"method": "raster_detection"},
            "confidence": None,
            "review_status": "needs_review",
            "attributes": {},
        }
    ]
    with pytest.raises(IRValidationError) as poly_err:
        validate_ir_document(bad_poly)
    assert any("self-intersect" in msg for msg in poly_err.value.errors)


def test_13_pixel_center_convention_and_boundary_containment() -> None:
    # 1-px horizontal line at pixel row y=80 (x=40..280) and 1-px vertical line at x=110 (y=110..180)
    # on a 320x200 image. Under pixel-center convention, pixel (col, row) maps to (col+0.5, row+0.5).
    w, h = 320, 200
    img = np.full((h, w, 3), 255, dtype=np.uint8)
    cv2.line(img, (40, 80), (280, 80), (0, 0, 0), 1)
    cv2.line(img, (110, 110), (110, 180), (0, 0, 0), 1)

    result = run_detection_pipeline(_encode_png_to_loaded(img))
    _assert_common_ir_invariants(result, w, h)
    lines = [e for e in result.ir_document["entities"] if e["type"] == "line"]
    assert len(lines) == 2

    horiz = min(
        lines,
        key=lambda e: abs(e["geometry"]["start"][1] - e["geometry"]["end"][1]),
    )
    vert = max(
        lines,
        key=lambda e: abs(e["geometry"]["start"][1] - e["geometry"]["end"][1]),
    )

    h_p1, h_p2 = _line_endpoints_in_original_raster(result, horiz)
    assert abs(0.5 * (h_p1[1] + h_p2[1]) - 80.5) <= 0.1
    assert _angle_diff_deg(_undirected_angle_deg(h_p1, h_p2), 0.0) <= 0.5

    v_p1, v_p2 = _line_endpoints_in_original_raster(result, vert)
    assert abs(0.5 * (v_p1[0] + v_p2[0]) - 110.5) <= 0.1
    assert _angle_diff_deg(_undirected_angle_deg(v_p1, v_p2), 90.0) <= 0.5

    # Border-touching rectangle must map strictly inside [0.5, w - 0.5] x [0.5, h - 0.5].
    bw, bh = 160, 120
    border_img = np.full((bh, bw, 3), 255, dtype=np.uint8)
    cv2.rectangle(border_img, (0, 0), (bw - 1, bh - 1), (0, 0, 0), 2)
    border_res = run_detection_pipeline(_encode_png_to_loaded(border_img))
    _assert_common_ir_invariants(border_res, bw, bh)
    assert len(border_res.ir_document["entities"]) == 1
    ring = [
        border_res.mapper.document_to_original(pt)
        for pt in border_res.ir_document["entities"][0]["geometry"]["outer_ring"]
    ]
    for x, y in ring:
        assert 0.5 <= x <= bw - 0.5
        assert 0.5 <= y <= bh - 0.5


def test_14_exif_rotated_jpeg_uses_normalized_bounds_and_coordinates() -> None:
    import struct

    # Raw stored JPEG is 300x200 with EXIF Orientation=6 (90 deg CW -> visual 200x300).
    raw = np.full((200, 300, 3), 255, dtype=np.uint8)
    cv2.rectangle(raw, (30, 40), (270, 160), (0, 0, 0), 3)
    ok, buf = cv2.imencode(".jpg", raw, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok

    tiff = bytearray(b"II\x2a\x00\x08\x00\x00\x00")
    tiff += struct.pack("<HHHIHHI", 1, 0x0112, 3, 1, 6, 0, 0)
    app1_payload = b"Exif\x00\x00" + bytes(tiff)
    app1 = b"\xff\xe1" + struct.pack(">H", len(app1_payload) + 2) + app1_payload
    jpeg_rot90 = buf.tobytes()[:2] + app1 + buf.tobytes()[2:]

    loaded = load_and_validate_image(jpeg_rot90, filename="rot90.jpg", declared_mime="image/jpeg")
    result = run_detection_pipeline(loaded)
    _assert_common_ir_invariants(result, 200, 300)
    assert result.ir_document["document"]["bounds"] == {
        "min_x": 0.0,
        "min_y": 0.0,
        "max_x": 200.0,
        "max_y": 300.0,
    }
    polygons = [e for e in result.ir_document["entities"] if e["type"] == "polygon"]
    assert len(polygons) == 1
    # Original (30..270, 40..160) in 300x200 rotated 90 deg CW becomes x in 40..160, y in 30..270.
    ring_orig = [
        result.mapper.document_to_original(pt)
        for pt in polygons[0]["geometry"]["outer_ring"]
    ]
    xs = [pt[0] for pt in ring_orig]
    ys = [pt[1] for pt in ring_orig]
    assert 35.0 <= min(xs) <= 45.0
    assert 155.0 <= max(xs) <= 165.0
    assert 25.0 <= min(ys) <= 35.0
    assert 265.0 <= max(ys) <= 275.0
