from typing import Any
import uuid

from app.coordinate_mapper import RasterToDocumentMapper
from app.detection_config import DetectionPipelineConfig
from app.image_loader import LoadedImage
from app.primitive_classifier import ClassifiedPrimitives


def _base_provenance(
    *,
    source_file_id: str | None,
    region_px: list[float],
    algorithm_name: str,
    algorithm_version: str,
    mapper: RasterToDocumentMapper,
) -> dict[str, Any]:
    tf = mapper.preprocessing.deskew_transform
    return {
        "method": "raster_detection",
        "source_file_id": source_file_id,
        "page_index": None,
        "source_entity_handle": None,
        "region": region_px,
        "region_coordinate_space": "raster_px",
        "algorithm_name": algorithm_name,
        "algorithm_version": algorithm_version,
        "derived_from": None,
        "metadata": {
            "deskew_applied": tf.applied,
            "deskew_angle_deg": tf.angle_deg,
            "deskew_inverse_affine_matrix": tf.inverse_affine_matrix,
            "original_raster_size_px": [tf.original_width_px, tf.original_height_px],
            "processed_raster_size_px": [tf.processed_width_px, tf.processed_height_px],
        },
    }


def generate_ir_document(
    *,
    loaded_image: LoadedImage,
    primitives: ClassifiedPrimitives,
    mapper: RasterToDocumentMapper,
    config: DetectionPipelineConfig,
    document_id: str | None = None,
    source_file_id: str | None = None,
) -> dict[str, Any]:
    """Build an IR v1.0 document in uncalibrated pixel cartesian_y_up coordinates."""
    doc_id = document_id or f"doc_{uuid.uuid4().hex[:12]}"
    width = float(loaded_image.width_px)
    height = float(loaded_image.height_px)

    entities: list[dict[str, Any]] = []
    entity_index = 1

    for poly in primitives.polygons:
        doc_ring = [mapper.deskewed_to_document(pt) for pt in poly.outer_ring]
        region = mapper.original_region_for_deskewed_points(poly.outer_ring)
        attributes: dict[str, Any] = {
            "area_px2": round(poly.area_px2, 2),
            "closure_applied": poly.closure_applied,
        }
        if poly.is_rectangle:
            attributes["shape_hint"] = "rectangle"

        entities.append(
            {
                "id": f"entity_{entity_index:04d}",
                "type": "polygon",
                "geometry": {"outer_ring": doc_ring},
                "layer": "unclassified",
                "source": _base_provenance(
                    source_file_id=source_file_id,
                    region_px=region,
                    algorithm_name="opencv_contour_polygon_v1",
                    algorithm_version=config.algorithm_version,
                    mapper=mapper,
                ),
                "confidence": None,
                "review_status": "needs_review",
                "attributes": attributes,
            }
        )
        entity_index += 1

    for line in primitives.lines:
        doc_start = mapper.deskewed_to_document(line.start)
        doc_end = mapper.deskewed_to_document(line.end)
        region = mapper.original_region_for_deskewed_points([line.start, line.end])
        entities.append(
            {
                "id": f"entity_{entity_index:04d}",
                "type": "line",
                "geometry": {
                    "start": doc_start,
                    "end": doc_end,
                },
                "layer": "unclassified",
                "source": _base_provenance(
                    source_file_id=source_file_id,
                    region_px=region,
                    algorithm_name="opencv_hough_line_merge_v1",
                    algorithm_version=config.algorithm_version,
                    mapper=mapper,
                ),
                "confidence": line.support_ratio,
                "review_status": "needs_review",
                "attributes": {
                    "length_px": round(line.length_px, 3),
                    "merged_segment_count": line.merged_segment_count,
                },
            }
        )
        entity_index += 1

    for polyline in primitives.polylines:
        doc_points = [mapper.deskewed_to_document(pt) for pt in polyline.points]
        region = mapper.original_region_for_deskewed_points(polyline.points)
        entities.append(
            {
                "id": f"entity_{entity_index:04d}",
                "type": "polyline",
                "geometry": {
                    "points": doc_points,
                    "closed": polyline.closed,
                },
                "layer": "unclassified",
                "source": _base_provenance(
                    source_file_id=source_file_id,
                    region_px=region,
                    algorithm_name="opencv_polyline_v1",
                    algorithm_version=config.algorithm_version,
                    mapper=mapper,
                ),
                "confidence": None,
                "review_status": "needs_review",
                "attributes": {},
            }
        )
        entity_index += 1

    return {
        "schema_version": "1.0",
        "document": {
            "id": doc_id,
            "units": "px",
            "coordinate_system": "cartesian_y_up",
            "coordinate_convention": {
                "axis_x": "right",
                "axis_y": "up",
                "origin": "document_origin",
            },
            "bounds": {
                "min_x": 0.0,
                "min_y": 0.0,
                "max_x": width,
                "max_y": height,
            },
            "raster_dimensions": {
                "width_px": loaded_image.width_px,
                "height_px": loaded_image.height_px,
            },
            "transforms": {
                "raster_to_document": {
                    "model": "affine",
                    "matrix": mapper.raster_to_document_matrix(),
                    "residual_error": None,
                },
                "document_to_physical_mm": None,
            },
            "calibration": {
                "status": "uncalibrated",
                "mode": "none",
                "confirmed_by_user": False,
                "units_per_px": [1.0, 1.0],
                "mm_per_document_unit": None,
                "notes": (
                    "Uncalibrated raster document space in px; "
                    "no physical millimeter scale is assumed."
                ),
            },
        },
        "entities": entities,
    }
