import type { IRDocument } from "./ir.js";

export type SupportedUploadImageFormat = "png" | "jpeg";

export interface ProcessingSummary {
  width_px: number;
  height_px: number;
  entity_count: number;
  validation_passed: boolean;
  schema_version: string;
  document_id: string;
  detected_format: SupportedUploadImageFormat;
  units: string;
  deskew_applied: boolean;
  deskew_angle_deg: number;
  svg_viewbox: string;
}

export interface ProcessingData {
  ir_document: IRDocument;
  svg: string;
  summary: ProcessingSummary;
}

export interface ProcessSuccessResponse {
  success: true;
  data: ProcessingData;
}

export interface ProcessingErrorDetail {
  code: string;
  message: string;
  details?: string[] | null;
}

export interface ProcessingErrorResponse {
  success: false;
  error: ProcessingErrorDetail;
}

export function isProcessingErrorResponse(
  value: unknown
): value is ProcessingErrorResponse {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  if (obj.success !== false) {
    return false;
  }
  if (typeof obj.error !== "object" || obj.error === null || Array.isArray(obj.error)) {
    return false;
  }
  const err = obj.error as Record<string, unknown>;
  if (typeof err.code !== "string" || err.code.length === 0) {
    return false;
  }
  if (typeof err.message !== "string" || err.message.length === 0) {
    return false;
  }
  if (
    err.details !== undefined &&
    err.details !== null &&
    (!Array.isArray(err.details) || err.details.some((item) => typeof item !== "string"))
  ) {
    return false;
  }
  return true;
}
