export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024; // 20 MB

const ALLOWED_MIME_TYPES = new Set([
  "image/png",
  "image/x-png",
  "image/jpeg",
  "image/jpg",
  "image/pjpeg",
]);

const ALLOWED_EXTENSIONS = [".png", ".jpg", ".jpeg"] as const;

export type DetectedMagicFormat =
  | "png"
  | "jpeg"
  | "WebP"
  | "GIF"
  | "BMP"
  | "HEIC/AVIF"
  | null;

export async function inspectFileMagicFormat(
  file: File
): Promise<DetectedMagicFormat> {
  if (typeof file.slice !== "function") {
    return null;
  }
  const head = file.slice(0, 16);
  let buffer: ArrayBuffer;
  if (typeof head.arrayBuffer === "function") {
    buffer = await head.arrayBuffer();
  } else if (typeof FileReader !== "undefined") {
    buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(reader.result);
        } else {
          reject(new Error("Unexpected FileReader result"));
        }
      };
      reader.onerror = () => reject(reader.error ?? new Error("Failed to read file header"));
      reader.readAsArrayBuffer(head);
    });
  } else {
    return null;
  }
  const bytes = new Uint8Array(buffer);
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "WebP";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "GIF";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "BMP";
  }
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    return "HEIC/AVIF";
  }
  return null;
}

export type FileValidationResult =
  | { valid: true }
  | { valid: false; code: "empty_file" | "file_too_large" | "unsupported_file_type"; message: string };

function getLowerExtension(filename: string): string {
  const dotIdx = filename.lastIndexOf(".");
  if (dotIdx < 0) return "";
  return filename.slice(dotIdx).toLowerCase();
}

export function validateImageFile(file: File): FileValidationResult {
  const normalizedMime = (file.type || "").split(";")[0].trim().toLowerCase();
  const ext = getLowerExtension(file.name);

  if (normalizedMime) {
    if (!ALLOWED_MIME_TYPES.has(normalizedMime)) {
      return {
        valid: false,
        code: "unsupported_file_type",
        message: `Unsupported file type '${normalizedMime}'. Please select a PNG or JPG/JPEG image.`,
      };
    }
  } else if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
    return {
      valid: false,
      code: "unsupported_file_type",
      message: "Unsupported file format. Please select a PNG or JPG/JPEG image.",
    };
  }

  if (file.size <= 0) {
    return {
      valid: false,
      code: "empty_file",
      message: "Selected file is empty (0 bytes).",
    };
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return {
      valid: false,
      code: "file_too_large",
      message: `File size (${formatFileSize(file.size)}) exceeds the 20 MB limit.`,
    };
  }

  return { valid: true };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function buildSvgDownloadFilename(originalFilename: string | undefined): string {
  const raw = (originalFilename ?? "").replace(/\\/g, "/").split("/").pop()?.trim() ?? "";
  const withoutImageExt = raw.replace(/\.(png|jpe?g)$/i, "");
  const sanitized = withoutImageExt
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "");
  const base = sanitized || "floor-plan";
  return `${base.slice(0, 120)}.svg`;
}

export function createSvgBlob(svg: string): Blob {
  return new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
}

export function triggerSvgDownload(
  svg: string,
  originalFilename?: string
): string {
  const filename = buildSvgDownloadFilename(originalFilename);
  const blob = createSvgBlob(svg);
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  }
  return filename;
}
