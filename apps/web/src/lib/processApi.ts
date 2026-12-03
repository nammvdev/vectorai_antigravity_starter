import {
  isProcessingErrorResponse,
  type ProcessSuccessResponse,
} from "@vectorai/contracts";
import { inspectFileMagicFormat } from "./fileValidation";

export const DEFAULT_PROCESS_TIMEOUT_MS = 65_000;

export class ProcessApiError extends Error {
  readonly code: string;
  readonly details: string[] | null;
  readonly statusCode?: number;

  constructor(
    code: string,
    message: string,
    details: string[] | null = null,
    statusCode?: number
  ) {
    super(message);
    this.name = "ProcessApiError";
    this.code = code;
    this.details = details;
    this.statusCode = statusCode;
  }
}

export function getApiBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_API_BASE_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    "http://127.0.0.1:4000";
  return raw.replace(/\/+$/, "");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidProcessSuccessPayload(
  payload: unknown
): payload is ProcessSuccessResponse {
  if (!isPlainObject(payload) || payload.success !== true || !isPlainObject(payload.data)) {
    return false;
  }
  const { ir_document, svg, summary } = payload.data;
  if (typeof svg !== "string" || !svg.includes("<svg")) {
    return false;
  }
  if (
    !isPlainObject(ir_document) ||
    typeof ir_document.schema_version !== "string" ||
    !isPlainObject(ir_document.document) ||
    !Array.isArray(ir_document.entities)
  ) {
    return false;
  }
  if (!isPlainObject(summary)) {
    return false;
  }
  return (
    typeof summary.width_px === "number" &&
    typeof summary.height_px === "number" &&
    typeof summary.entity_count === "number" &&
    typeof summary.validation_passed === "boolean" &&
    typeof summary.schema_version === "string"
  );
}

export interface ProcessFloorPlanOptions {
  baseUrl?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function processFloorPlan(
  file: File,
  options: ProcessFloorPlanOptions = {}
): Promise<ProcessSuccessResponse> {
  const baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, "");
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROCESS_TIMEOUT_MS;

  let uploadFile = file;
  try {
    const detectedFormat = await inspectFileMagicFormat(file);
    if (detectedFormat === "png" || detectedFormat === "jpeg") {
      const targetMime = detectedFormat === "png" ? "image/png" : "image/jpeg";
      const currentMime = (file.type || "").split(";")[0].trim().toLowerCase();
      if (currentMime !== targetMime) {
        uploadFile = new File([file], file.name, { type: targetMime });
      }
    } else if (detectedFormat !== null) {
      throw new ProcessApiError(
        "unsupported_image_format",
        `This file's actual format is ${detectedFormat} (even if named .png/.jpg). Please export or convert it to a real PNG or JPEG image.`
      );
    }
  } catch (err) {
    if (err instanceof ProcessApiError) {
      throw err;
    }
  }

  const formData = new FormData();
  formData.append("file", uploadFile, uploadFile.name);

  const controller = new AbortController();
  let timedOut = false;

  const onCallerAbort = () => {
    controller.abort();
  };
  if (options.signal) {
    if (options.signal.aborted) {
      controller.abort();
    } else {
      options.signal.addEventListener("abort", onCallerAbort, { once: true });
    }
  }

  const timerId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api/v1/process`, {
      method: "POST",
      body: formData,
      signal: controller.signal,
    });
  } catch {
    if (timedOut) {
      throw new ProcessApiError(
        "request_timeout",
        "Processing request timed out. Please verify the processor is responsive and try again.",
        null,
        504
      );
    }
    if (options.signal?.aborted) {
      throw new ProcessApiError(
        "request_cancelled",
        "Processing request was cancelled."
      );
    }
    throw new ProcessApiError(
      "network_error",
      `Unable to reach the API server at ${baseUrl}. Confirm Express API and FastAPI processor are running.`
    );
  } finally {
    clearTimeout(timerId);
    options.signal?.removeEventListener("abort", onCallerAbort);
  }

  let parsedBody: unknown = null;
  try {
    const text = await response.text();
    parsedBody = text ? (JSON.parse(text) as unknown) : null;
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    if (isProcessingErrorResponse(parsedBody)) {
      throw new ProcessApiError(
        parsedBody.error.code,
        parsedBody.error.message,
        parsedBody.error.details ?? null,
        response.status
      );
    }
    throw new ProcessApiError(
      "http_error",
      `Processing failed with HTTP ${response.status}.`,
      null,
      response.status
    );
  }

  if (!isValidProcessSuccessPayload(parsedBody)) {
    throw new ProcessApiError(
      "malformed_response",
      "Received an unexpected or malformed response from the processing API.",
      null,
      response.status
    );
  }

  return parsedBody;
}
