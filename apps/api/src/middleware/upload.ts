import type { NextFunction, Request, RequestHandler, Response } from "express";
import multer from "multer";
import type { SupportedUploadImageFormat } from "@vectorai/contracts";
import { ApiError } from "../errors/apiError.js";

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

const ALLOWED_MIME_TO_FORMAT: Record<string, SupportedUploadImageFormat> = {
  "image/png": "png",
  "image/x-png": "png",
  "image/jpeg": "jpeg",
  "image/jpg": "jpeg",
  "image/pjpeg": "jpeg",
};

const GENERIC_UPLOAD_MIMES = new Set(["", "application/octet-stream"]);

function normalizeMimeType(rawMime: string | undefined): string {
  return (rawMime ?? "").split(";")[0].trim().toLowerCase();
}

function detectFormatFromMagicBytes(buffer: Buffer): SupportedUploadImageFormat | null {
  if (buffer.length >= PNG_MAGIC.length && buffer.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    return "png";
  }
  if (buffer.length >= JPEG_MAGIC.length && buffer.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) {
    return "jpeg";
  }
  return null;
}

function describeUnsupportedMagicBytes(buffer: Buffer): string | null {
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "WebP";
  }
  if (buffer.length >= 6 && buffer.subarray(0, 4).toString("ascii") === "GIF8") {
    return "GIF";
  }
  if (buffer.length >= 2 && buffer.subarray(0, 2).toString("ascii") === "BM") {
    return "BMP";
  }
  if (buffer.length >= 12 && buffer.subarray(4, 8).toString("ascii") === "ftyp") {
    return "HEIC/AVIF";
  }
  return null;
}

export function sanitizeUploadFilename(
  rawFilename: string | undefined,
  format: SupportedUploadImageFormat
): string {
  const normalized = (rawFilename ?? "").replace(/\\/g, "/");
  const base = normalized.split("/").pop()?.trim() ?? "";
  const cleaned = base.replace(/[^A-Za-z0-9._-]/g, "_");
  if (!cleaned || cleaned === "." || cleaned === ".." || cleaned.startsWith(".")) {
    return format === "png" ? "drawing.png" : "drawing.jpg";
  }
  return cleaned.slice(0, 128);
}

export function createUploadImageMiddleware(maxUploadBytes: number): RequestHandler[] {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxUploadBytes,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      const normalizedMime = normalizeMimeType(file.mimetype);
      if (
        !(normalizedMime in ALLOWED_MIME_TO_FORMAT) &&
        !GENERIC_UPLOAD_MIMES.has(normalizedMime)
      ) {
        cb(
          new ApiError(
            415,
            "unsupported_mime_type",
            `Unsupported file type '${file.mimetype || "unknown"}'. Only PNG and JPEG images are allowed.`
          )
        );
        return;
      }
      cb(null, true);
    },
  });

  const parseMultipart: RequestHandler = (req: Request, res: Response, next: NextFunction) => {
    upload.single("file")(req, res, (err: unknown) => {
      if (err) {
        if (err instanceof ApiError) {
          next(err);
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            next(
              new ApiError(
                413,
                "file_too_large",
                `Uploaded file exceeds maximum allowed size of ${maxUploadBytes} bytes.`
              )
            );
            return;
          }
          if (err.code === "LIMIT_UNEXPECTED_FILE") {
            next(
              new ApiError(
                400,
                "unexpected_field",
                "Uploaded file must be sent in the 'file' form field."
              )
            );
            return;
          }
          next(new ApiError(400, "invalid_upload", "Invalid file upload request."));
          return;
        }
        next(err);
        return;
      }
      next();
    });
  };

  const validateUploadedFile: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
    const file = req.file;
    if (!file) {
      next(
        new ApiError(
          400,
          "missing_file",
          "No file uploaded. Provide a PNG or JPEG image in the 'file' field."
        )
      );
      return;
    }

    if (file.size === 0 || file.buffer.length === 0) {
      next(new ApiError(400, "empty_file", "Uploaded image is empty."));
      return;
    }

    const normalizedMime = normalizeMimeType(file.mimetype);
    const isGenericMime = GENERIC_UPLOAD_MIMES.has(normalizedMime);
    const expectedFormat = ALLOWED_MIME_TO_FORMAT[normalizedMime];
    if (!expectedFormat && !isGenericMime) {
      next(
        new ApiError(
          415,
          "unsupported_mime_type",
          "Unsupported MIME type. Only PNG and JPEG images are allowed."
        )
      );
      return;
    }

    const detectedFormat = detectFormatFromMagicBytes(file.buffer);
    if (!detectedFormat) {
      const actualKind = describeUnsupportedMagicBytes(file.buffer);
      next(
        new ApiError(
          415,
          "invalid_magic_bytes",
          actualKind
            ? `File appears to be a ${actualKind} image, not a real PNG or JPEG. Please export or convert it to PNG or JPEG.`
            : "File signature does not match a supported PNG or JPEG image."
        )
      );
      return;
    }

    if (expectedFormat && detectedFormat !== expectedFormat) {
      next(
        new ApiError(
          415,
          "mime_mismatch",
          `Declared MIME type '${normalizedMime}' does not match detected format '${detectedFormat}'.`
        )
      );
      return;
    }

    file.originalname = sanitizeUploadFilename(file.originalname, detectedFormat);
    file.mimetype = detectedFormat === "png" ? "image/png" : "image/jpeg";
    next();
  };

  return [parseMultipart, validateUploadedFile];
}
