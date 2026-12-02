from typing import Any

import pytest

from app.ir_geometry_validator import validate_ir_geometry
from app.ir_schema_validator import validate_ir_schema
from app.ir_validator import IRValidationError, validate_ir_document


def _sample_ir(entities: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    return {
        "schema_version": "1.0",
        "document": {
            "id": "doc_validation_test",
            "units": "mm",
            "coordinate_system": "cartesian_y_up",
            "bounds": {"min_x": 0.0, "min_y": 0.0, "max_x": 1000.0, "max_y": 800.0},
        },
        "entities": entities or [],
    }


def test_schema_validation_and_geometry_validation_are_independent() -> None:
    # Schema-valid polygon that violates geometry invariant (self-intersecting bowtie).
    doc = _sample_ir(
        [
            {
                "id": "ent_bowtie",
                "type": "polygon",
                "geometry": {
                    "outer_ring": [
                        [0.0, 0.0],
                        [100.0, 100.0],
                        [100.0, 0.0],
                        [0.0, 100.0],
                    ]
                },
                "layer": "walls",
                "source": {"method": "dxf_native"},
                "confidence": None,
                "review_status": "needs_review",
                "attributes": {},
            }
        ]
    )

    assert validate_ir_schema(doc) == []
    geom_issues = validate_ir_geometry(doc)
    assert len(geom_issues) == 1
    assert geom_issues[0].entity_id == "ent_bowtie"
    assert "outer_ring" in geom_issues[0].field

    with pytest.raises(IRValidationError) as exc_info:
        validate_ir_document(doc)
    assert exc_info.value.schema_issues == []
    assert len(exc_info.value.geometry_issues) == 1
    assert "[entity=ent_bowtie]" in exc_info.value.errors[0]


def test_schema_validation_reports_entity_id_and_field_path() -> None:
    doc = _sample_ir(
        [
            {
                "id": "ent_bad_line",
                "type": "line",
                "geometry": {"start": [10.0, 20.0]},  # missing 'end'
                "layer": "0",
                "source": {"method": "manual_input"},
                "confidence": None,
                "review_status": "needs_review",
                "attributes": {},
            }
        ]
    )

    schema_issues = validate_ir_schema(doc)
    assert len(schema_issues) >= 1
    assert any(issue.entity_id == "ent_bad_line" for issue in schema_issues)
    assert any("geometry" in issue.field for issue in schema_issues)

    with pytest.raises(IRValidationError) as exc_info:
        validate_ir_document(doc)
    assert any("[entity=ent_bad_line]" in msg for msg in exc_info.value.errors)


def test_geometry_validation_rejects_duplicate_ids_and_invalid_bounds_and_nan() -> None:
    dup_doc = _sample_ir(
        [
            {
                "id": "dup_1",
                "type": "line",
                "geometry": {"start": [0.0, 0.0], "end": [10.0, 0.0]},
                "layer": "0",
                "source": {"method": "manual_input"},
                "review_status": "accepted",
                "attributes": {},
            },
            {
                "id": "dup_1",
                "type": "line",
                "geometry": {"start": [0.0, 10.0], "end": [10.0, 10.0]},
                "layer": "0",
                "source": {"method": "manual_input"},
                "review_status": "accepted",
                "attributes": {},
            },
        ]
    )
    dup_issues = validate_ir_geometry(dup_doc)
    assert any(i.entity_id == "dup_1" and "duplicate" in i.message for i in dup_issues)

    bad_bounds = _sample_ir()
    bad_bounds["document"]["bounds"] = {"min_x": 100.0, "min_y": 0.0, "max_x": 50.0, "max_y": 200.0}
    bounds_issues = validate_ir_geometry(bad_bounds)
    assert any("/document/bounds/max_x" in i.field for i in bounds_issues)

    nan_doc = _sample_ir(
        [
            {
                "id": "ent_nan",
                "type": "line",
                "geometry": {"start": [float("nan"), 0.0], "end": [10.0, 0.0]},
                "layer": "0",
                "source": {"method": "manual_input"},
                "review_status": "needs_review",
                "attributes": {},
            }
        ]
    )
    nan_issues = validate_ir_geometry(nan_doc)
    assert any(i.entity_id == "ent_nan" and "non-finite" in i.message for i in nan_issues)
