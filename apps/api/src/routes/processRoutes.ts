import { Router } from "express";
import { createProcessController } from "../controllers/processController.js";
import { createUploadImageMiddleware } from "../middleware/upload.js";
import type { ProcessorClient } from "../services/processorClient.js";

export interface ProcessRouterOptions {
  maxUploadBytes: number;
  processorClient: ProcessorClient;
}

export function createProcessRouter(options: ProcessRouterOptions): Router {
  const router = Router();
  const uploadMiddleware = createUploadImageMiddleware(options.maxUploadBytes);
  const processController = createProcessController(options.processorClient);

  router.post("/process", ...uploadMiddleware, processController);

  return router;
}
