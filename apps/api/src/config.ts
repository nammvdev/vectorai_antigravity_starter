import "dotenv/config";

export interface ApiConfig {
  port: number;
  corsOrigin: string;
  processorUrl: string;
  processorTimeoutMs: number;
  version: string;
}

export function loadConfig(): ApiConfig {
  const port = Number(process.env.API_PORT ?? 4000);
  const timeoutMs = Number(process.env.PROCESSOR_TIMEOUT_MS ?? 3000);

  return {
    port: Number.isFinite(port) && port > 0 ? port : 4000,
    corsOrigin: process.env.API_CORS_ORIGIN ?? "http://localhost:3000",
    processorUrl: (process.env.PROCESSOR_URL ?? "http://localhost:8000").replace(/\/+$/, ""),
    processorTimeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 3000,
    version: "0.1.0",
  };
}
