import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { ProcessSuccessResponse } from "@vectorai/contracts";
import { ApiError } from "../errors/apiError.js";
import type { ProcessorClient } from "../services/processorClient.js";

export function createProcessController(processorClient: ProcessorClient): RequestHandler {
  return async (
    req: Request,
    res: Response<ProcessSuccessResponse>,
    next: NextFunction
  ): Promise<void> => {
    try {
      const file = req.file;
      if (!file) {
        throw new ApiError(
          400,
          "missing_file",
          "No file uploaded. Provide a PNG or JPEG image in the 'file' field."
        );
      }

      const result = await processorClient.processRasterImage({
        buffer: file.buffer,
        filename: file.originalname,
        mimeType: file.mimetype,
      });

      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  };
}
