from dataclasses import dataclass
from functools import lru_cache
import json
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

_DEFAULT_SCHEMA_PATH = (
    Path(__file__).resolve().parents[3]
    / "packages"
    / "contracts"
    / "schemas"
    / "ir-v1.0.schema.json"
)


@dataclass(frozen=True)
class SchemaIssue:
    entity_id: str | None
    field: str
    message: str

    def format(self) -> str:
        prefix = f"[entity={self.entity_id}] " if self.entity_id else ""
        return f"{prefix}{self.field}: {self.message}"


@lru_cache(maxsize=4)
def _load_validator(schema_path: str) -> Draft202012Validator:
    path = Path(schema_path)
    schema = json.loads(path.read_text(encoding="utf-8"))
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def _extract_entity_id(document: Any, path_parts: list[Any]) -> str | None:
    if (
        isinstance(document, dict)
        and len(path_parts) >= 2
        and path_parts[0] == "entities"
        and isinstance(path_parts[1], int)
    ):
        entities = document.get("entities")
        if isinstance(entities, list) and 0 <= path_parts[1] < len(entities):
            ent = entities[path_parts[1]]
            if isinstance(ent, dict) and isinstance(ent.get("id"), str):
                return ent["id"]
    return None


def _resolve_oneof_context(err: Any) -> list[Any]:
    """Extract the most specific schema errors when a oneOf branch matches the entity type."""
    context = getattr(err, "context", None) or []
    if not context:
        return [err]

    by_branch: dict[Any, list[Any]] = {}
    for sub in context:
        branch = sub.schema_path[0] if sub.schema_path else None
        by_branch.setdefault(branch, []).append(sub)

    matching_branch_errors: list[Any] = []
    for sub_list in by_branch.values():
        has_type_mismatch = any(
            sub.absolute_path and sub.absolute_path[-1] == "type"
            for sub in sub_list
        )
        if not has_type_mismatch:
            matching_branch_errors.extend(sub_list)

    if matching_branch_errors:
        resolved: list[Any] = []
        for sub in matching_branch_errors:
            resolved.extend(_resolve_oneof_context(sub))
        return resolved

    return [err]


def validate_ir_schema(
    document: dict[str, Any],
    *,
    schema_path: Path | None = None,
) -> list[SchemaIssue]:
    """Validate an IR v1.0 document strictly against the JSON Schema Draft 2020-12 contract."""
    if not isinstance(document, dict):
        return [
            SchemaIssue(
                entity_id=None,
                field="/",
                message="IR document must be a JSON object",
            )
        ]

    resolved_path = str((schema_path or _DEFAULT_SCHEMA_PATH).resolve())
    validator = _load_validator(resolved_path)

    issues: list[SchemaIssue] = []
    schema_errors = sorted(validator.iter_errors(document), key=lambda e: list(e.path))
    for top_err in schema_errors:
        expanded = (
            _resolve_oneof_context(top_err)
            if top_err.validator == "oneOf"
            else [top_err]
        )
        for err in expanded:
            parts = list(err.absolute_path)
            field_path = "/" + "/".join(str(p) for p in parts) if parts else "/"
            entity_id = _extract_entity_id(document, parts)
            issues.append(
                SchemaIssue(
                    entity_id=entity_id,
                    field=field_path,
                    message=err.message,
                )
            )
    return issues
