import logging
from xml.etree import ElementTree as ET

import cv2
from fastapi import APIRouter, File, UploadFile
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from app.detection_pipeline import DetectionPipelineResult, run_detection_pipeline
from app.image_loader import (
    DEFAULT_MAX_IMAGE_BYTES,
    ImageValidationError,
    LoadedImage,
    load_and_validate_image,
)
from app.ir_validator import IRValidationError
from app.schemas.processing import (
    ErrorDetail,
    ErrorResponse,
    ProcessingData,
    ProcessingSummary,
    ProcessSuccessResponse,
)
from app.svg_exporter import SVGExportResult, export_ir_to_svg
from app.svg_validator import SVGValidationError

logger = logging.getLogger(__name__)

_READ_CHUNK_BYTES = 256 * 1024

_IMAGE_ERROR_STATUS: dict[str, int] = {
    "empty_file": 400,
    "unsafe_filename": 400,
    "invalid_dimensions": 400,
    "file_too_large": 413,
    "decompression_bomb": 413,
    "invalid_magic_bytes": 415,
    "unsupported_mime_type": 415,
    "mime_mismatch": 415,
    "decode_failed": 422,
}

router = APIRouter(prefix="/api/v1", tags=["processing"])


class _StageError(Exception):
    """Internal control-flow exception mapping pipeline errors to safe HTTP responses."""

    def __init__(
        self,
        status_code: int,
        code: str,
        message: str,
        details: list[str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code
        self.message = message
        self.details = details


def _error_json_response(
    status_code: int,
    code: str,
    message: str,
    details: list[str] | None = None,
) -> JSONResponse:
    payload = ErrorResponse(
        success=False,
        error=ErrorDetail(code=code, message=message, details=details),
    )
    return JSONResponse(status_code=status_code, content=payload.model_dump())


async def _read_upload_bounded(upload: UploadFile, max_bytes: int) -> bytes:
    """Read uploaded bytes in bounded chunks so oversized payloads fail fast."""
    chunks: list[bytes] = []
    total_bytes = 0
    while True:
        chunk = await upload.read(_READ_CHUNK_BYTES)
        if not chunk:
            break
        total_bytes += len(chunk)
        if total_bytes > max_bytes:
            raise ImageValidationError(
                "file_too_large",
                f"Image size exceeds limit of {max_bytes} bytes.",
            )
        chunks.append(chunk)
    return b"".join(chunks)


def _run_raster_to_svg_sync(
    raw_bytes: bytes,
    *,
    filename: str,
    declared_mime: str | None,
) -> ProcessSuccessResponse:
    """Execute validation, detection pipeline, IR validation, and SVG export synchronously."""
    try:
        loaded_image: LoadedImage = load_and_validate_image(
            raw_bytes,
            filename=filename,
            declared_mime=declared_mime,
        )
    except ImageValidationError as exc:
        http_status = _IMAGE_ERROR_STATUS.get(exc.code, 400)
        raise _StageError(http_status, exc.code, exc.message) from exc
    except cv2.error as exc:
        raise _StageError(
            422,
            "decode_failed",
            "Failed to decode the uploaded raster image.",
        ) from exc

    try:
        pipeline_result: DetectionPipelineResult = run_detection_pipeline(loaded_image)
    except IRValidationError as exc:
        raise _StageError(
            422,
            "ir_validation_failed",
            "Generated IR v1.0 document failed validation.",
            details=exc.errors[:10],
        ) from exc
    except (ValueError, cv2.error) as exc:
        raise _StageError(
            422,
            "detection_failed",
            f"Raster preprocessing or primitive detection failed: {exc}",
        ) from exc

    if not pipeline_result.validation.valid:
        raise _StageError(
            422,
            "ir_validation_failed",
            "Generated IR v1.0 document failed validation.",
            details=pipeline_result.validation.errors[:10],
        )

    try:
        svg_result: SVGExportResult = export_ir_to_svg(pipeline_result.ir_document)
    except IRValidationError as exc:
        raise _StageError(
            422,
            "ir_validation_failed",
            "IR v1.0 document failed validation prior to SVG export.",
            details=exc.errors[:10],
        ) from exc
    except SVGValidationError as exc:
        raise _StageError(
            422,
            "svg_validation_failed",
            "Exported SVG document failed validation.",
            details=exc.errors[:10],
        ) from exc
    except (ValueError, ET.ParseError) as exc:
        raise _StageError(
            422,
            "svg_export_failed",
            f"Failed to export IR document to SVG: {exc}",
        ) from exc

    if not svg_result.validation.valid:
        raise _StageError(
            422,
            "svg_validation_failed",
            "Exported SVG document failed validation.",
            details=svg_result.validation.errors[:10],
        )

    doc_header = pipeline_result.ir_document["document"]
    deskew_tf = pipeline_result.preprocessing.deskew_transform
    summary = ProcessingSummary(
        width_px=loaded_image.width_px,
        height_px=loaded_image.height_px,
        entity_count=svg_result.entity_count,
        validation_passed=True,
        schema_version=str(pipeline_result.ir_document["schema_version"]),
        document_id=str(doc_header["id"]),
        detected_format=loaded_image.detected_format,
        units=str(doc_header["units"]),
        deskew_applied=deskew_tf.applied,
        deskew_angle_deg=deskew_tf.angle_deg,
        svg_viewbox=svg_result.viewbox,
    )

    return ProcessSuccessResponse(
        success=True,
        data=ProcessingData(
            ir_document=pipeline_result.ir_document,
            svg=svg_result.svg,
            summary=summary,
        ),
    )


@router.post(
    "/process",
    response_model=ProcessSuccessResponse,
    summary="Process a raster floor plan image into IR v1.0 and validated SVG",
    description=(
        "Accepts a PNG or JPG/JPEG image via multipart/form-data (max 20 MB, max 16,000 px per side, "
        "max 64 million pixels). Validates file signatures and image headers, runs deterministic "
        "preprocessing and primitive detection, generates and validates an IR v1.0 document, and "
        "exports and validates structured SVG output."
    ),
    responses={
        200: {"model": ProcessSuccessResponse, "description": "Image processed into validated IR and SVG."},
        400: {"model": ErrorResponse, "description": "Empty upload, invalid filename, or invalid dimensions."},
        413: {"model": ErrorResponse, "description": "File size, image dimensions, or pixel count exceeded."},
        415: {"model": ErrorResponse, "description": "Unsupported media type or mismatched file signature."},
        422: {"model": ErrorResponse, "description": "Image decode, detection, IR validation, or SVG validation failure."},
        500: {"model": ErrorResponse, "description": "Unexpected internal server error."},
    },
)
async def process_raster_image(
    file: UploadFile = File(
        ...,
        description="PNG or JPG/JPEG technical drawing image (max 20 MB).",
    ),
) -> ProcessSuccessResponse | JSONResponse:
    """Validate an uploaded raster drawing and convert it into IR v1.0 and structured SVG."""
    try:
        try:
            raw_bytes = await _read_upload_bounded(file, DEFAULT_MAX_IMAGE_BYTES)
        except ImageValidationError as exc:
            http_status = _IMAGE_ERROR_STATUS.get(exc.code, 400)
            return _error_json_response(http_status, exc.code, exc.message)

        filename = file.filename if file.filename is not None else "upload.bin"
        declared_mime = file.content_type or None

        return await run_in_threadpool(
            _run_raster_to_svg_sync,
            raw_bytes,
            filename=filename,
            declared_mime=declared_mime,
        )
    except _StageError as exc:
        return _error_json_response(
            exc.status_code,
            exc.code,
            exc.message,
            details=exc.details,
        )
    except Exception:
        logger.exception("Unexpected error during POST /api/v1/process")
        return _error_json_response(
            500,
            "internal_error",
            "An unexpected internal error occurred while processing the image.",
        )
    finally:
        await file.close()
