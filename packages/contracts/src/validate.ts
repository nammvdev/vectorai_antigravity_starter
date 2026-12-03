import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import type { IRDocument } from "./ir.js";
import type { ProcessSuccessResponse } from "./processing.js";

const schemaPath = new URL("../schemas/ir-v1.0.schema.json", import.meta.url);
export const IR_V1_JSON_SCHEMA = JSON.parse(
  readFileSync(schemaPath, "utf8")
) as Record<string, unknown>;

const ajv = new Ajv2020({
  allErrors: true,
  strict: true,
  allowUnionTypes: true,
});

const validateSchemaFn: ValidateFunction<IRDocument> =
  ajv.compile<IRDocument>(IR_V1_JSON_SCHEMA);

export interface SchemaValidationResult {
  valid: boolean;
  errors: ErrorObject[];
}

export type DocumentValidationResult =
  | { valid: true; data: IRDocument; errors: [] }
  | { valid: false; errors: string[] };

/**
 * Validates raw data strictly against `schemas/ir-v1.0.schema.json` using AJV Draft 2020-12.
 */
export function validateIRSchema(data: unknown): SchemaValidationResult {
  const valid = validateSchemaFn(data);
  return {
    valid: Boolean(valid),
    errors: validateSchemaFn.errors ? [...validateSchemaFn.errors] : [],
  };
}

/**
 * Validates both the IR v1.0 JSON Schema and geometric invariants that cannot be
 * expressed cleanly in JSON Schema alone (strictly positive bounds span, non-zero arc sweep).
 */
export function validateIRDocument(data: unknown): DocumentValidationResult {
  const schemaResult = validateIRSchema(data);
  if (!schemaResult.valid) {
    return {
      valid: false,
      errors: schemaResult.errors.map((err) => {
        const path = err.instancePath || "/";
        return `${path}: ${err.message ?? "schema validation error"}`;
      }),
    };
  }

  const doc = data as IRDocument;
  const semanticErrors: string[] = [];

  if (doc.document.bounds.max_x <= doc.document.bounds.min_x) {
    semanticErrors.push(
      "/document/bounds: max_x must be strictly greater than min_x"
    );
  }
  if (doc.document.bounds.max_y <= doc.document.bounds.min_y) {
    semanticErrors.push(
      "/document/bounds: max_y must be strictly greater than min_y"
    );
  }

  doc.entities.forEach((entity, index) => {
    if (entity.type === "arc") {
      const normalizedDelta =
        (((entity.geometry.end_angle_deg - entity.geometry.start_angle_deg) %
          360) +
          360) %
        360;
      if (normalizedDelta === 0) {
        semanticErrors.push(
          `/entities/${index}/geometry: arc must have non-zero sweep (use circle for full 360°)`
        );
      }
    }
  });

  if (semanticErrors.length > 0) {
    return { valid: false, errors: semanticErrors };
  }

  return { valid: true, data: doc, errors: [] };
}

export type ProcessResponseValidationResult =
  | { valid: true; data: ProcessSuccessResponse; errors: [] }
  | { valid: false; errors: string[] };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validates a processor `POST /api/v1/process` success payload against the shared
 * response contract and validates `data.ir_document` via `validateIRDocument`.
 */
export function validateProcessSuccessResponse(
  payload: unknown
): ProcessResponseValidationResult {
  const errors: string[] = [];
  if (!isPlainObject(payload)) {
    return { valid: false, errors: ["/: response must be a JSON object"] };
  }
  if (payload.success !== true) {
    errors.push("/success: expected boolean literal true");
  }
  if (!isPlainObject(payload.data)) {
    errors.push("/data: expected object");
    return { valid: false, errors };
  }

  const data = payload.data;
  if (typeof data.svg !== "string" || !data.svg.includes("<svg")) {
    errors.push("/data/svg: expected non-empty SVG XML string");
  }

  if (!isPlainObject(data.summary)) {
    errors.push("/data/summary: expected object");
  } else {
    const summary = data.summary;
    if (
      typeof summary.width_px !== "number" ||
      !Number.isInteger(summary.width_px) ||
      summary.width_px < 1
    ) {
      errors.push("/data/summary/width_px: expected positive integer");
    }
    if (
      typeof summary.height_px !== "number" ||
      !Number.isInteger(summary.height_px) ||
      summary.height_px < 1
    ) {
      errors.push("/data/summary/height_px: expected positive integer");
    }
    if (
      typeof summary.entity_count !== "number" ||
      !Number.isInteger(summary.entity_count) ||
      summary.entity_count < 0
    ) {
      errors.push("/data/summary/entity_count: expected non-negative integer");
    }
    if (summary.validation_passed !== true) {
      errors.push("/data/summary/validation_passed: expected true");
    }
    if (typeof summary.schema_version !== "string" || summary.schema_version.length === 0) {
      errors.push("/data/summary/schema_version: expected non-empty string");
    }
    if (typeof summary.document_id !== "string" || summary.document_id.length === 0) {
      errors.push("/data/summary/document_id: expected non-empty string");
    }
    if (summary.detected_format !== "png" && summary.detected_format !== "jpeg") {
      errors.push("/data/summary/detected_format: expected 'png' or 'jpeg'");
    }
    if (typeof summary.units !== "string" || summary.units.length === 0) {
      errors.push("/data/summary/units: expected non-empty string");
    }
    if (typeof summary.deskew_applied !== "boolean") {
      errors.push("/data/summary/deskew_applied: expected boolean");
    }
    if (
      typeof summary.deskew_angle_deg !== "number" ||
      !Number.isFinite(summary.deskew_angle_deg)
    ) {
      errors.push("/data/summary/deskew_angle_deg: expected finite number");
    }
    if (typeof summary.svg_viewbox !== "string" || summary.svg_viewbox.length === 0) {
      errors.push("/data/summary/svg_viewbox: expected non-empty string");
    }
  }

  const irResult = validateIRDocument(data.ir_document);
  if (!irResult.valid) {
    for (const err of irResult.errors) {
      errors.push(`/data/ir_document${err.startsWith("/") ? err : `/${err}`}`);
    }
  } else if (
    isPlainObject(data.summary) &&
    typeof data.summary.entity_count === "number" &&
    irResult.data.entities.length !== data.summary.entity_count
  ) {
    errors.push(
      `/data/summary/entity_count: expected ${irResult.data.entities.length} matching ir_document.entities length`
    );
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: payload as unknown as ProcessSuccessResponse,
    errors: [],
  };
}
