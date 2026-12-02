import { readFileSync } from "node:fs";
import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import type { IRDocument } from "./ir.js";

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
