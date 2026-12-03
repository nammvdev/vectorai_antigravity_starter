import cors from "cors";
import express, { type Express, type Request, type Response } from "express";
import {
  IR_SCHEMA_VERSION,
  SUPPORTED_DIMENSION_TYPES,
  SUPPORTED_IR_ENTITY_TYPES,
  SUPPORTED_REVIEW_STATUSES,
  type IRContractInfoResponse,
  type ProcessorBridgeHealthResponse,
  type ServiceHealthResponse,
} from "@vectorai/contracts";
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  DEFAULT_PROCESSOR_PROCESS_TIMEOUT_MS,
  type ApiConfig,
} from "./config.js";
import { errorHandler } from "./middleware/errorHandler.js";
import { createProcessRouter } from "./routes/processRoutes.js";
import { createProcessorClient } from "./services/processorClient.js";

function buildApiHealth(config: ApiConfig): ServiceHealthResponse {
  return {
    status: "ok",
    service: "api",
    version: config.version,
    milestone: "mvp-0",
    timestamp: new Date().toISOString(),
    uptime_seconds: Number(process.uptime().toFixed(2)),
    details: {
      node_version: process.version,
      processor_url: config.processorUrl,
    },
  };
}

export function createApp(config: ApiConfig): Express {
  const app = express();

  app.use(
    cors({
      origin: config.corsOrigin,
    })
  );
  app.use(express.json());

  app.get("/health", (_req: Request, res: Response<ServiceHealthResponse>) => {
    res.status(200).json(buildApiHealth(config));
  });

  app.get(
    "/health/processor",
    async (_req: Request, res: Response<ProcessorBridgeHealthResponse>) => {
      const apiHealth = buildApiHealth(config);
      const targetUrl = `${config.processorUrl}/health`;

      try {
        const response = await fetch(targetUrl, {
          method: "GET",
          signal: AbortSignal.timeout(config.processorTimeoutMs),
        });

        if (!response.ok) {
          res.status(502).json({
            status: "degraded",
            api: apiHealth,
            processor: null,
            error: `Processor health check returned HTTP ${response.status}`,
          });
          return;
        }

        const processorHealth = (await response.json()) as ServiceHealthResponse;
        res.status(200).json({
          status: processorHealth.status === "ok" ? "ok" : "degraded",
          api: apiHealth,
          processor: processorHealth,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to reach processor service";
        res.status(503).json({
          status: "degraded",
          api: apiHealth,
          processor: null,
          error: message,
        });
      }
    }
  );

  app.get(
    "/api/contracts/ir",
    (_req: Request, res: Response<IRContractInfoResponse>) => {
      res.status(200).json({
        schema_version: IR_SCHEMA_VERSION,
        coordinate_system: "cartesian_y_up",
        supported_entity_types: SUPPORTED_IR_ENTITY_TYPES,
        supported_dimension_types: SUPPORTED_DIMENSION_TYPES,
        review_statuses: SUPPORTED_REVIEW_STATUSES,
      });
    }
  );

  const processorClient = createProcessorClient({
    baseUrl: config.processorUrl,
    timeoutMs:
      config.processorProcessTimeoutMs ?? DEFAULT_PROCESSOR_PROCESS_TIMEOUT_MS,
  });

  app.use(
    "/api/v1",
    createProcessRouter({
      maxUploadBytes: config.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES,
      processorClient,
    })
  );

  app.use(errorHandler);

  return app;
}
