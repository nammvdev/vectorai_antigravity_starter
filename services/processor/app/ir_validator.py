from dataclasses import dataclass
from pathlib import Path
from typing import Any

from app.ir_geometry_validator import GeometryIssue, validate_ir_geometry
from app.ir_schema_validator import SchemaIssue, validate_ir_schema


class IRValidationError(ValueError):
    """Raised when an IR v1.0 document fails schema or geometric invariant validation."""

    def __init__(
        self,
        errors: list[str],
        *,
        schema_issues: list[SchemaIssue] | None = None,
        geometry_issues: list[GeometryIssue] | None = None,
    ) -> None:
        self.errors = errors
        self.schema_issues = schema_issues or []
        self.geometry_issues = geometry_issues or []
        summary = "; ".join(errors[:5])
        if len(errors) > 5:
            summary += f" (+{len(errors) - 5} more)"
        super().__init__(f"IR v1.0 validation failed: {summary}")


@dataclass(frozen=True)
class IRValidationResult:
    valid: bool
    errors: list[str]
    schema_issues: list[SchemaIssue]
    geometry_issues: list[GeometryIssue]


def validate_ir_document(
    document: dict[str, Any],
    *,
    schema_path: Path | None = None,
) -> IRValidationResult:
    """Run separated JSON Schema validation and geometric invariant validation on IR v1.0."""
    # Check finite numbers / geometry sanity first if NaN/Inf is present (JSON does not allow NaN),
    # then validate schema, then complete geometric invariants.
    geometry_issues = validate_ir_geometry(document)
    schema_issues = validate_ir_schema(document, schema_path=schema_path)

    formatted_errors = [issue.format() for issue in schema_issues] + [
        issue.format() for issue in geometry_issues
    ]

    if formatted_errors:
        raise IRValidationError(
            formatted_errors,
            schema_issues=schema_issues,
            geometry_issues=geometry_issues,
        )

    return IRValidationResult(
        valid=True,
        errors=[],
        schema_issues=[],
        geometry_issues=[],
    )
