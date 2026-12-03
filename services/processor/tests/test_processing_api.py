import os
import struct
import tempfile
from typing import Any
from xml.etree import ElementTree as ET
import zlib

import cv2
from fastapi.testclient import TestClient
import numpy as np
import pytest

from app.image_loader import DEFAULT_MAX_IMAGE_BYTES
from app.ir_validator import IRValidationError, validate_ir_document
from app.main import app
import app.routes.processing as processing_route
from app.schemas.processing import ErrorResponse, ProcessSuccessResponse
from app.svg_exporter import SVG_NAMESPACE
from app.svg_validator import SVGValidationError, validate_svg_document

client = TestClient(app)


def _make_synthetic_floor_plan(width: int = 400, height: int = 300) -> np.ndarray:
    """Create a clean synthetic raster floor plan with an outer room and an interior wall."""
    canvas = np.full((height, width, 3), 255, dtype=np.uint8)
    # Outer room perimeter rectangle
    cv2.rectangle(canvas, (40, 40), (360, 260), (0, 0, 0), 3)
    # Interior partition line
    cv2.line(canvas, (200, 40), (200, 200), (0, 0, 0), 3)
    return canvas


def _encode_png(image: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", image)
    assert ok
    return buf.tobytes()


def _encode_jpeg(image: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok
    return buf.tobytes()


def _build_synthetic_png_with_ihdr(
    width_px: int,
    height_px: int,
    *,
    bit_depth: int = 8,
    color_type: int = 6,
    idat_payload: bytes | None = None,
) -> bytes:
    """Build minimal PNG bytes with arbitrary IHDR dimensions or corrupt IDAT payload."""
    ihdr_data = struct.pack(">IIBBBBB", width_px, height_px, bit_depth, color_type, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_data) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_data + struct.pack(">I", ihdr_crc)
    chunks = [ihdr_chunk]
    if idat_payload is not None:
        idat_crc = zlib.crc32(b"IDAT" + idat_payload) & 0xFFFFFFFF
        chunks.append(
            struct.pack(">I", len(idat_payload))
            + b"IDAT"
            + idat_payload
            + struct.pack(">I", idat_crc)
        )
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    chunks.append(struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc))
    return b"\x89PNG\r\n\x1a\n" + b"".join(chunks)


def _build_synthetic_jpeg_header(width_px: int, height_px: int, components: int = 3) -> bytes:
    """Build minimal JPEG SOI + SOF0 header bytes with arbitrary dimensions."""
    sof_payload = struct.pack(">BHHB", 8, height_px, width_px, components) + (
        b"\x01\x11\x00" * components
    )
    sof_segment = b"\xff\xc0" + struct.pack(">H", len(sof_payload) + 2) + sof_payload
    return b"\xff\xd8" + sof_segment + b"\xff\xd9"


def test_01_valid_png_upload_and_response_schema() -> None:
    img = _make_synthetic_floor_plan(400, 300)
    png_bytes = _encode_png(img)

    response = client.post(
        "/api/v1/process",
        files={"file": ("floor_plan.png", png_bytes, "image/png")},
    )
    assert response.status_code == 200

    payload = response.json()
    parsed = ProcessSuccessResponse.model_validate(payload)
    assert parsed.success is True

    summary = parsed.data.summary
    assert summary.width_px == 400
    assert summary.height_px == 300
    assert summary.detected_format == "png"
    assert summary.schema_version == "1.0"
    assert summary.units == "px"
    assert summary.validation_passed is True
    assert summary.entity_count >= 1
    assert summary.svg_viewbox == "0 -300 400 300"

    ir_doc = parsed.data.ir_document
    assert len(ir_doc["entities"]) == summary.entity_count
    assert validate_ir_document(ir_doc).valid is True

    svg_validation = validate_svg_document(parsed.data.svg)
    assert svg_validation.valid is True
    assert svg_validation.entity_count == summary.entity_count
    assert svg_validation.viewbox == (0.0, -300.0, 400.0, 300.0)

    root = ET.fromstring(parsed.data.svg)
    assert root.tag == f"{{{SVG_NAMESPACE}}}svg"
    assert root.attrib["width"] == "400px"
    assert root.attrib["height"] == "300px"
    assert root.attrib["viewBox"] == "0 -300 400 300"
    assert root.attrib["data-y-transform"] == "negate"


def test_02_valid_jpg_upload() -> None:
    img = _make_synthetic_floor_plan(360, 240)
    jpg_bytes = _encode_jpeg(img)

    response = client.post(
        "/api/v1/process",
        files={"file": ("scan.jpg", jpg_bytes, "image/jpeg")},
    )
    assert response.status_code == 200

    parsed = ProcessSuccessResponse.model_validate(response.json())
    assert parsed.data.summary.detected_format == "jpeg"
    assert parsed.data.summary.width_px == 360
    assert parsed.data.summary.height_px == 240
    assert parsed.data.summary.validation_passed is True
    assert parsed.data.summary.entity_count >= 1
    assert validate_ir_document(parsed.data.ir_document).valid is True
    assert validate_svg_document(parsed.data.svg).viewbox == (0.0, -240.0, 360.0, 240.0)


def test_03_empty_upload_returns_400() -> None:
    response = client.post(
        "/api/v1/process",
        files={"file": ("empty.png", b"", "image/png")},
    )
    assert response.status_code == 400
    err = ErrorResponse.model_validate(response.json())
    assert err.success is False
    assert err.error.code == "empty_file"


def test_04_unsupported_format_returns_415() -> None:
    # Unsupported MIME type
    resp_txt = client.post(
        "/api/v1/process",
        files={"file": ("notes.txt", b"hello world", "text/plain")},
    )
    assert resp_txt.status_code == 415
    err_txt = ErrorResponse.model_validate(resp_txt.json())
    assert err_txt.error.code == "invalid_magic_bytes"

    # Non-PNG/JPEG content disguised with image/png MIME type
    resp_spoof = client.post(
        "/api/v1/process",
        files={"file": ("fake.png", b"GIF89a\x01\x00\x01\x00", "image/png")},
    )
    assert resp_spoof.status_code == 415
    err_spoof = ErrorResponse.model_validate(resp_spoof.json())
    assert err_spoof.error.code == "invalid_magic_bytes"

    # Valid PNG bytes sent with mismatched JPEG MIME type
    png_bytes = _encode_png(_make_synthetic_floor_plan(100, 100))
    resp_mismatch = client.post(
        "/api/v1/process",
        files={"file": ("plan.jpg", png_bytes, "image/jpeg")},
    )
    assert resp_mismatch.status_code == 415
    err_mismatch = ErrorResponse.model_validate(resp_mismatch.json())
    assert err_mismatch.error.code == "mime_mismatch"


def test_05_corrupted_image_returns_422() -> None:
    corrupted_png = _build_synthetic_png_with_ihdr(
        200,
        150,
        bit_depth=8,
        color_type=2,
        idat_payload=b"not_valid_zlib_stream",
    )
    response = client.post(
        "/api/v1/process",
        files={"file": ("corrupt.png", corrupted_png, "image/png")},
    )
    assert response.status_code == 422
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "decode_failed"


def test_06_oversized_file_returns_413(monkeypatch: pytest.MonkeyPatch) -> None:
    # Lower the limit in route module for fast testing without allocating > 20 MB in CI,
    # while still verifying the default constant equals 20 MB.
    assert DEFAULT_MAX_IMAGE_BYTES == 20 * 1024 * 1024
    monkeypatch.setattr(processing_route, "DEFAULT_MAX_IMAGE_BYTES", 1024)

    png_bytes = _encode_png(_make_synthetic_floor_plan(400, 300))
    assert len(png_bytes) > 1024

    response = client.post(
        "/api/v1/process",
        files={"file": ("large.png", png_bytes, "image/png")},
    )
    assert response.status_code == 413
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "file_too_large"


def test_07_image_exceeding_dimension_and_pixel_limits_returns_413() -> None:
    # Exceeds MAX_IMAGE_DIMENSION_PX (16,000)
    wide_png = _build_synthetic_png_with_ihdr(16_001, 100, bit_depth=8, color_type=2)
    resp_dim = client.post(
        "/api/v1/process",
        files={"file": ("too_wide.png", wide_png, "image/png")},
    )
    assert resp_dim.status_code == 413
    err_dim = ErrorResponse.model_validate(resp_dim.json())
    assert err_dim.error.code == "decompression_bomb"

    # Within 16,000 px per side, but exceeds MAX_IMAGE_PIXELS (64,000,000)
    huge_jpeg = _build_synthetic_jpeg_header(9_000, 9_000, components=3)
    resp_px = client.post(
        "/api/v1/process",
        files={"file": ("too_many_pixels.jpg", huge_jpeg, "image/jpeg")},
    )
    assert resp_px.status_code == 413
    err_px = ErrorResponse.model_validate(resp_px.json())
    assert err_px.error.code == "decompression_bomb"


def test_08_detection_pipeline_failure_returns_422(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fail_detection(*_args: Any, **_kwargs: Any) -> Any:
        raise ValueError("Simulated contour/line detection failure")

    monkeypatch.setattr(processing_route, "run_detection_pipeline", _fail_detection)
    png_bytes = _encode_png(_make_synthetic_floor_plan(200, 150))

    response = client.post(
        "/api/v1/process",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert response.status_code == 422
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "detection_failed"


def test_09_ir_validation_failure_returns_422(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fail_ir(*_args: Any, **_kwargs: Any) -> Any:
        raise IRValidationError(["/entities/0/geometry/outer_ring: self-intersection detected"])

    monkeypatch.setattr(processing_route, "run_detection_pipeline", _fail_ir)
    png_bytes = _encode_png(_make_synthetic_floor_plan(200, 150))

    response = client.post(
        "/api/v1/process",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert response.status_code == 422
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "ir_validation_failed"
    assert err.error.details is not None
    assert len(err.error.details) == 1


def test_10_svg_export_failure_returns_422(monkeypatch: pytest.MonkeyPatch) -> None:
    def _fail_svg_export(*_args: Any, **_kwargs: Any) -> Any:
        raise ValueError("Unsupported IR entity type 'spline' in SVG exporter.")

    monkeypatch.setattr(processing_route, "export_ir_to_svg", _fail_svg_export)
    png_bytes = _encode_png(_make_synthetic_floor_plan(200, 150))

    response = client.post(
        "/api/v1/process",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert response.status_code == 422
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "svg_export_failed"

    def _fail_svg_validation(*_args: Any, **_kwargs: Any) -> Any:
        raise SVGValidationError(["Root <svg> must include a <metadata> element."])

    monkeypatch.setattr(processing_route, "export_ir_to_svg", _fail_svg_validation)
    val_resp = client.post(
        "/api/v1/process",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert val_resp.status_code == 422
    val_err = ErrorResponse.model_validate(val_resp.json())
    assert val_err.error.code == "svg_validation_failed"
    assert val_err.error.details == ["Root <svg> must include a <metadata> element."]


def test_11_unexpected_internal_error_returns_safe_500(monkeypatch: pytest.MonkeyPatch) -> None:
    def _boom(*_args: Any, **_kwargs: Any) -> Any:
        raise RuntimeError("/secret/internal/path/crash")

    monkeypatch.setattr(processing_route, "run_detection_pipeline", _boom)
    png_bytes = _encode_png(_make_synthetic_floor_plan(200, 150))

    response = client.post(
        "/api/v1/process",
        files={"file": ("plan.png", png_bytes, "image/png")},
    )
    assert response.status_code == 500
    err = ErrorResponse.model_validate(response.json())
    assert err.error.code == "internal_error"
    assert "/secret/internal/path" not in err.error.message
    assert "Traceback" not in response.text


def test_12_health_and_swagger_docs_and_temp_file_cleanup() -> None:
    # Existing health endpoint remains intact.
    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    assert health_resp.json()["status"] == "ok"
    assert health_resp.json()["service"] == "processor"

    # Swagger UI and OpenAPI schema expose /api/v1/process.
    docs_resp = client.get("/docs")
    assert docs_resp.status_code == 200
    openapi_resp = client.get("/openapi.json")
    assert openapi_resp.status_code == 200
    openapi = openapi_resp.json()
    assert "/api/v1/process" in openapi["paths"]
    assert "post" in openapi["paths"]["/api/v1/process"]

    # Verify >1 MB multipart upload (which triggers SpooledTemporaryFile) leaves no temp files behind.
    large_canvas = _make_synthetic_floor_plan(900, 900)
    ok, buf = cv2.imencode(".png", large_canvas, [int(cv2.IMWRITE_PNG_COMPRESSION), 0])
    assert ok
    large_png = buf.tobytes()
    assert len(large_png) > 1024 * 1024

    tmp_dir = tempfile.gettempdir()
    before = set(os.listdir(tmp_dir))
    resp = client.post(
        "/api/v1/process",
        files={"file": ("spooled_large.png", large_png, "image/png")},
    )
    assert resp.status_code == 200
    after = set(os.listdir(tmp_dir))
    assert after - before == set()
