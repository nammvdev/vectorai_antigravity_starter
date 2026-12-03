import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import type { ProcessingErrorResponse } from "@vectorai/contracts";
import { ApiError } from "../errors/apiError.js";

function sendErrorResponse(
  res: Response<ProcessingErrorResponse>,
  statusCode: number,
  code: string,
  message: string,
  details?: string[] | null
): void {
  res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      ...(details && details.length > 0 ? { details } : {}),
    },
  });
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response<ProcessingErrorResponse>,
  next: NextFunction
): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof ApiError) {
    sendErrorResponse(res, err.statusCode, err.code, err.message, err.details);
    return;
  }

  if (err instanceof multer.MulterError) {
    if (err.code === "LIMIT_FILE_SIZE") {
      sendErrorResponse(
        res,
        413,
        "file_too_large",
        "Uploaded file exceeds the maximum allowed size."
      );
      return;
    }
    if (err.code === "LIMIT_UNEXPECTED_FILE") {
      sendErrorResponse(
        res,
        400,
        "unexpected_field",
        "Uploaded file must be provided in the 'file' field."
      );
      return;
    }
    sendErrorResponse(res, 400, "invalid_upload", "Invalid multipart file upload.");
    return;
  }

  if (
    err instanceof Error &&
    (err.message.includes("Multipart") || err.message.includes("Unexpected end of form"))
  ) {
    sendErrorResponse(
      res,
      400,
      "invalid_multipart",
      "Malformed multipart/form-data request."
    );
    return;
  }

  console.error("[vectorai-api] Unhandled request error:", err instanceof Error ? err.message : err);
  sendErrorResponse(
    res,
    500,
    "internal_error",
    "An unexpected internal error occurred."
  );
}
