import {
  isProcessingErrorResponse,
  type ProcessSuccessResponse,
} from "@vectorai/contracts";
import { validateProcessSuccessResponse } from "@vectorai/contracts/validate";
import { ApiError } from "../errors/apiError.js";

export interface ProcessorUploadInput {
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

export interface ProcessorClient {
  processRasterImage(input: ProcessorUploadInput): Promise<ProcessSuccessResponse>;
}

export interface ProcessorClientOptions {
  baseUrl: string;
  timeoutMs: number;
}

function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === "TimeoutError" || err.name === "AbortError")
  );
}

export function createProcessorClient(options: ProcessorClientOptions): ProcessorClient {
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  return {
    async processRasterImage(input: ProcessorUploadInput): Promise<ProcessSuccessResponse> {
      const formData = new FormData();
      const blob = new Blob([new Uint8Array(input.buffer)], {
        type: input.mimeType,
      });
      formData.append("file", blob, input.filename);

      let response: Response;
      try {
        response = await fetch(`${baseUrl}/api/v1/process`, {
          method: "POST",
          body: formData,
          signal: AbortSignal.timeout(options.timeoutMs),
        });
      } catch (err) {
        if (isTimeoutError(err)) {
          throw new ApiError(
            504,
            "processor_timeout",
            "Processing service timed out while processing the image."
          );
        }
        throw new ApiError(
          503,
          "processor_unavailable",
          "Processing service is currently unavailable."
        );
      }

      if (!response.ok) {
        let errorPayload: unknown = null;
        try {
          errorPayload = await response.json();
        } catch {
          errorPayload = null;
        }

        if (isProcessingErrorResponse(errorPayload)) {
          const safeStatus =
            response.status >= 400 && response.status < 600 ? response.status : 502;
          const message =
            safeStatus >= 500
              ? "Processing service encountered an internal error."
              : errorPayload.error.message;
          throw new ApiError(
            safeStatus,
            errorPayload.error.code,
            message,
            safeStatus >= 500 ? null : errorPayload.error.details ?? null
          );
        }

        if (response.status === 422) {
          throw new ApiError(
            422,
            "processor_validation_error",
            "Processing service rejected the uploaded request."
          );
        }

        throw new ApiError(
          502,
          "processor_bad_response",
          `Processing service returned an unexpected HTTP ${response.status} response.`
        );
      }

      let rawBody: unknown;
      try {
        rawBody = await response.json();
      } catch {
        throw new ApiError(
          502,
          "processor_malformed_response",
          "Processing service returned malformed JSON."
        );
      }

      const validation = validateProcessSuccessResponse(rawBody);
      if (!validation.valid) {
        throw new ApiError(
          502,
          "processor_malformed_response",
          "Processing service response failed contract validation.",
          validation.errors.slice(0, 10)
        );
      }

      return validation.data;
    },
  };
}
