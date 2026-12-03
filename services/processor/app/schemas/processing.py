from typing import Any, Literal

from pydantic import BaseModel, Field

from app.image_loader import ImageFormat


class ProcessingSummary(BaseModel):
    """Summary metadata derived from image validation, detection, and SVG export."""

    width_px: int = Field(..., ge=1, description="Original raster image width in pixels.")
    height_px: int = Field(..., ge=1, description="Original raster image height in pixels.")
    entity_count: int = Field(..., ge=0, description="Number of vector entities in IR and SVG.")
    validation_passed: bool = Field(
        ...,
        description="True only when both IR v1.0 and exported SVG validation pass.",
    )
    schema_version: str = Field(..., description="IR schema version (e.g. '1.0').")
    document_id: str = Field(..., description="Generated IR document identifier.")
    detected_format: ImageFormat = Field(
        ...,
        description="Image format detected strictly from file magic bytes ('png' or 'jpeg').",
    )
    units: str = Field(..., description="Document coordinate units from IR header.")
    deskew_applied: bool = Field(
        ...,
        description="Whether deterministic deskew rotation was applied during preprocessing.",
    )
    deskew_angle_deg: float = Field(
        ...,
        description="Estimated scan skew angle in degrees.",
    )
    svg_viewbox: str = Field(..., description="Exported SVG viewBox attribute value.")


class ProcessingData(BaseModel):
    """Payload returned on successful raster-to-SVG processing."""

    ir_document: dict[str, Any] = Field(
        ...,
        description="Validated IR v1.0 document preserving geometry and source provenance.",
    )
    svg: str = Field(..., description="Validated structured SVG XML document.")
    summary: ProcessingSummary


class ProcessSuccessResponse(BaseModel):
    """Successful response envelope for POST /api/v1/process."""

    success: Literal[True] = True
    data: ProcessingData


class ErrorDetail(BaseModel):
    """Structured error payload without internal stack traces or filesystem paths."""

    code: str = Field(..., description="Stable machine-readable error code.")
    message: str = Field(..., description="Human-readable error description.")
    details: list[str] | None = Field(
        default=None,
        description="Optional list of validation errors.",
    )


class ErrorResponse(BaseModel):
    """Consistent error response envelope for failed processing requests."""

    success: Literal[False] = False
    error: ErrorDetail
