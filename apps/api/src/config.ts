import "dotenv/config";

export const DEFAULT_MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB, aligned with Python processor
export const DEFAULT_PROCESSOR_PROCESS_TIMEOUT_MS = 60_000;

export interface ApiConfig {
  port: number;
  corsOrigin: string;
  processorUrl: string;
  processorTimeoutMs: number;
  processorProcessTimeoutMs?: number;
  maxUploadBytes?: number;
  version: string;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

export function loadConfig(): ApiConfig {
  const rawProcessorUrl =
    process.env.PROCESSOR_BASE_URL ??
    process.env.PROCESSOR_URL ??
    "http://127.0.0.1:8000";

  return {
    port: parsePositiveInt(process.env.API_PORT, 4000),
    corsOrigin: process.env.API_CORS_ORIGIN ?? "http://localhost:3000",
    processorUrl: rawProcessorUrl.replace(/\/+$/, ""),
    processorTimeoutMs: parsePositiveInt(process.env.PROCESSOR_TIMEOUT_MS, 3000),
    processorProcessTimeoutMs: parsePositiveInt(
      process.env.PROCESSOR_PROCESS_TIMEOUT_MS,
      DEFAULT_PROCESSOR_PROCESS_TIMEOUT_MS
    ),
    maxUploadBytes: parsePositiveInt(
      process.env.MAX_UPLOAD_BYTES,
      DEFAULT_MAX_UPLOAD_BYTES
    ),
    version: "0.1.0",
  };
}
