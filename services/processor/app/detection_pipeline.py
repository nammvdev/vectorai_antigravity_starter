from dataclasses import dataclass
from typing import Any

from app.contour_detector import DetectedContour, detect_contours
from app.coordinate_mapper import RasterToDocumentMapper
from app.detection_config import DetectionPipelineConfig
from app.image_loader import LoadedImage
from app.ir_generator import generate_ir_document
from app.ir_validator import IRValidationResult, validate_ir_document
from app.line_detector import DetectedLine, detect_lines
from app.preprocessing import PreprocessingConfig, PreprocessingResult, preprocess_image
from app.primitive_classifier import ClassifiedPrimitives, classify_primitives


@dataclass(frozen=True)
class DetectionPipelineResult:
    """Complete output from Milestone 2 detection + IR generation + validation."""

    ir_document: dict[str, Any]
    validation: IRValidationResult
    preprocessing: PreprocessingResult
    mapper: RasterToDocumentMapper
    raw_lines: list[DetectedLine]
    raw_contours: list[DetectedContour]
    classified: ClassifiedPrimitives


def run_detection_pipeline(
    loaded_image: LoadedImage,
    *,
    preprocessing_config: PreprocessingConfig | None = None,
    detection_config: DetectionPipelineConfig | None = None,
    document_id: str | None = None,
    source_file_id: str | None = None,
) -> DetectionPipelineResult:
    """Execute Preprocessing -> Line/Contour Detection -> Classification -> IR -> Validation."""
    det_cfg = detection_config or DetectionPipelineConfig()
    preprocessing = preprocess_image(loaded_image.image_bgr, preprocessing_config)

    raw_lines = detect_lines(preprocessing.deskewed_binary_fg, det_cfg.lines)
    raw_contours = detect_contours(preprocessing.deskewed_binary_fg, det_cfg.contours)

    classified = classify_primitives(raw_lines, raw_contours, det_cfg.classifier)

    mapper = RasterToDocumentMapper(
        original_width_px=loaded_image.width_px,
        original_height_px=loaded_image.height_px,
        preprocessing=preprocessing,
    )

    ir_document = generate_ir_document(
        loaded_image=loaded_image,
        primitives=classified,
        mapper=mapper,
        config=det_cfg,
        document_id=document_id,
        source_file_id=source_file_id,
    )
    validation = validate_ir_document(ir_document)

    return DetectionPipelineResult(
        ir_document=ir_document,
        validation=validation,
        preprocessing=preprocessing,
        mapper=mapper,
        raw_lines=raw_lines,
        raw_contours=raw_contours,
        classified=classified,
    )
