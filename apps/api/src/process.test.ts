import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import type {
  IRDocument,
  ProcessingErrorResponse,
  ProcessSuccessResponse,
} from "@vectorai/contracts";
import { validateProcessSuccessResponse } from "@vectorai/contracts/validate";
import { createApp } from "./app.js";
import type { ApiConfig } from "./config.js";
import { createProcessController } from "./controllers/processController.js";
import { errorHandler } from "./middleware/errorHandler.js";
import express from "express";

const VALID_PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xff, 0xff, 0x3f,
  0x00, 0x05, 0xfe, 0x02, 0xfe, 0xdc, 0xcc, 0x59,
  0xe7, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

const VALID_JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0x08, 0x06, 0x06, 0x07, 0x06, 0x05, 0x08,
  0x07, 0x07, 0x07, 0x09, 0x09, 0x08, 0x0a, 0x0c,
  0x14, 0x0d, 0x0c, 0x0b, 0x0b, 0x0c, 0x19, 0x12,
  0x13, 0x0f, 0x14, 0x1d, 0x1a, 0x1f, 0x1e, 0x1d,
  0x1a, 0x1c, 0x1c, 0x20, 0x24, 0x2e, 0x27, 0x20,
  0x22, 0x2c, 0x23, 0x1c, 0x1c, 0x28, 0x37, 0x29,
  0x2c, 0x30, 0x31, 0x34, 0x34, 0x34, 0x1f, 0x27,
  0x39, 0x3d, 0x38, 0x32, 0x3c, 0x2e, 0x33, 0x34,
  0x32, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4,
  0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14,
  0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01,
  0x00, 0x00, 0x3f, 0x00, 0xd2, 0xcf, 0x20, 0xff,
  0xd9,
]);

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildSyntheticFloorPlanPng(width = 200, height = 150): Buffer {
  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height, 255);
  for (let y = 0; y < height; y += 1) {
    raw[y * stride] = 0; // filter type 0
    const onTopOrBottom = y >= 30 && y <= 32 || y >= 118 && y <= 120;
    const insideY = y >= 30 && y <= 120;
    for (let x = 30; x <= 170; x += 1) {
      const onLeftOrRight = insideY && ((x >= 30 && x <= 32) || (x >= 168 && x <= 170));
      if (onTopOrBottom || onLeftOrRight) {
        const offset = y * stride + 1 + x * 3;
        raw[offset] = 0;
        raw[offset + 1] = 0;
        raw[offset + 2] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = deflateSync(raw);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function buildSampleProcessorResponse(
  format: "png" | "jpeg" = "png"
): ProcessSuccessResponse {
  const irDocument: IRDocument = {
    schema_version: "1.0",
    document: {
      id: "doc_test_1234",
      units: "px",
      coordinate_system: "cartesian_y_up",
      coordinate_convention: {
        axis_x: "right",
        axis_y: "up",
        origin: "document_origin",
      },
      bounds: { min_x: 0, min_y: 0, max_x: 400, max_y: 300 },
      raster_dimensions: { width_px: 400, height_px: 300 },
      transforms: {
        raster_to_document: {
          model: "affine",
          matrix: [
            [1, 0, 0],
            [0, -1, 300],
          ],
          residual_error: null,
        },
        document_to_physical_mm: null,
      },
      calibration: {
        status: "uncalibrated",
        mode: "none",
        confirmed_by_user: false,
        units_per_px: [1, 1],
        mm_per_document_unit: null,
      },
    },
    entities: [
      {
        id: "entity_0001",
        type: "line",
        geometry: { start: [40, 200], end: [360, 200] },
        layer: "unclassified",
        source: {
          method: "raster_detection",
          algorithm_name: "opencv_hough_line_merge_v1",
          algorithm_version: "1.0.0",
        },
        confidence: 0.98,
        review_status: "needs_review",
        attributes: { length_px: 320 },
      },
    ],
  };

  return {
    success: true,
    data: {
      ir_document: irDocument,
      svg: '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="400px" height="300px" viewBox="0 -300 400 300"><metadata/><g id="layer_unclassified"><line id="entity_0001" x1="40" y1="-200" x2="360" y2="-200" data-entity-id="entity_0001"/></g></svg>\n',
      summary: {
        width_px: 400,
        height_px: 300,
        entity_count: 1,
        validation_passed: true,
        schema_version: "1.0",
        document_id: "doc_test_1234",
        detected_format: format,
        units: "px",
        deskew_applied: false,
        deskew_angle_deg: 0,
        svg_viewbox: "0 -300 400 300",
      },
    },
  };
}

async function startHttpServer(
  server: http.Server
): Promise<{ url: string; close: () => Promise<void> }> {
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}

function makeTestConfig(
  processorUrl: string,
  overrides: Partial<ApiConfig> = {}
): ApiConfig {
  return {
    port: 0,
    corsOrigin: "http://localhost:3000",
    processorUrl,
    processorTimeoutMs: 1000,
    processorProcessTimeoutMs: 5000,
    maxUploadBytes: 20 * 1024 * 1024,
    version: "0.1.0",
    ...overrides,
  };
}

function buildMultipartForm(
  fieldName: string,
  buffer: Buffer,
  filename: string,
  mimeType: string
): FormData {
  const form = new FormData();
  form.append(fieldName, new Blob([new Uint8Array(buffer)], { type: mimeType }), filename);
  return form;
}

async function readRawRequestBody(req: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

test("POST /api/v1/process forwards valid PNG and preserves IR, SVG, and summary", async () => {
  let receivedContentType = "";
  let receivedBody = "";
  const expectedResponse = buildSampleProcessorResponse("png");

  const mockProcessor = await startHttpServer(
    http.createServer(async (req, res) => {
      if (req.url === "/api/v1/process" && req.method === "POST") {
        receivedContentType = req.headers["content-type"] ?? "";
        receivedBody = (await readRawRequestBody(req)).toString("latin1");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(expectedResponse));
        return;
      }
      res.writeHead(404);
      res.end();
    })
  );

  const app = createApp(makeTestConfig(mockProcessor.url));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "../unsafe/floor_plan.png", "image/png"),
    });

    assert.equal(res.status, 200);
    const body = (await res.json()) as ProcessSuccessResponse;
    assert.deepEqual(body, expectedResponse);
    assert.match(receivedContentType, /^multipart\/form-data; boundary=/);
    assert.ok(receivedBody.includes('name="file"'));
    assert.ok(receivedBody.includes('filename="floor_plan.png"'));
    assert.ok(receivedBody.includes("Content-Type: image/png"));
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("POST /api/v1/process forwards valid JPEG upload and normalizes image/jpg", async () => {
  let receivedBody = "";
  const expectedResponse = buildSampleProcessorResponse("jpeg");

  const mockProcessor = await startHttpServer(
    http.createServer(async (req, res) => {
      if (req.url === "/api/v1/process" && req.method === "POST") {
        receivedBody = (await readRawRequestBody(req)).toString("latin1");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(expectedResponse));
        return;
      }
      res.writeHead(404);
      res.end();
    })
  );

  const app = createApp(makeTestConfig(mockProcessor.url));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_JPEG_BYTES, "scan.jpg", "image/jpg"),
    });

    assert.equal(res.status, 200);
    const body = (await res.json()) as ProcessSuccessResponse;
    assert.equal(body.data.summary.detected_format, "jpeg");
    assert.ok(receivedBody.includes('filename="scan.jpg"'));
    assert.ok(receivedBody.includes("Content-Type: image/jpeg"));
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("POST /api/v1/process returns 400 when file is missing or uploaded under wrong field", async () => {
  const app = createApp(makeTestConfig("http://127.0.0.1:59999"));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const missingRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
    });
    assert.equal(missingRes.status, 400);
    const missingBody = (await missingRes.json()) as ProcessingErrorResponse;
    assert.equal(missingBody.success, false);
    assert.equal(missingBody.error.code, "missing_file");

    const wrongFieldRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("image", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(wrongFieldRes.status, 400);
    const wrongFieldBody = (await wrongFieldRes.json()) as ProcessingErrorResponse;
    assert.equal(wrongFieldBody.success, false);
    assert.equal(wrongFieldBody.error.code, "unexpected_field");
  } finally {
    await apiServer.close();
  }
});

test("POST /api/v1/process returns 400 when uploaded file is empty", async () => {
  const app = createApp(makeTestConfig("http://127.0.0.1:59999"));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", Buffer.alloc(0), "empty.png", "image/png"),
    });
    assert.equal(res.status, 400);
    const body = (await res.json()) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "empty_file");
  } finally {
    await apiServer.close();
  }
});

test("POST /api/v1/process returns 415 for unsupported MIME type, spoofed signature, or MIME mismatch", async () => {
  const app = createApp(makeTestConfig("http://127.0.0.1:59999"));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const txtRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", Buffer.from("plain text"), "notes.txt", "text/plain"),
    });
    assert.equal(txtRes.status, 415);
    const txtBody = (await txtRes.json()) as ProcessingErrorResponse;
    assert.equal(txtBody.error.code, "unsupported_mime_type");

    const spoofRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", Buffer.from("GIF89a123456"), "fake.png", "image/png"),
    });
    assert.equal(spoofRes.status, 415);
    const spoofBody = (await spoofRes.json()) as ProcessingErrorResponse;
    assert.equal(spoofBody.error.code, "invalid_magic_bytes");

    const mismatchRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "actually_png.jpg", "image/jpeg"),
    });
    assert.equal(mismatchRes.status, 415);
    const mismatchBody = (await mismatchRes.json()) as ProcessingErrorResponse;
    assert.equal(mismatchBody.error.code, "mime_mismatch");

    const webpHeader = Buffer.from("RIFF\x24\x00\x00\x00WEBPVP8 ", "ascii");
    const webpRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", webpHeader, "disguised.jpg", "image/jpeg"),
    });
    assert.equal(webpRes.status, 415);
    const webpBody = (await webpRes.json()) as ProcessingErrorResponse;
    assert.equal(webpBody.error.code, "invalid_magic_bytes");
    assert.match(webpBody.error.message, /WebP/);
  } finally {
    await apiServer.close();
  }
});

test("POST /api/v1/process returns 413 when uploaded file exceeds maxUploadBytes", async () => {
  const app = createApp(
    makeTestConfig("http://127.0.0.1:59999", { maxUploadBytes: 32 })
  );
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    assert.ok(VALID_PNG_BYTES.length > 32);
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "too_big.png", "image/png"),
    });
    assert.equal(res.status, 413);
    const body = (await res.json()) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "file_too_large");
  } finally {
    await apiServer.close();
  }
});

test("POST /api/v1/process propagates processor validation errors cleanly", async () => {
  const mockProcessor = await startHttpServer(
    http.createServer((req, res) => {
      if (req.url === "/api/v1/process" && req.method === "POST") {
        const errorResp: ProcessingErrorResponse = {
          success: false,
          error: {
            code: "ir_validation_failed",
            message: "Generated IR v1.0 document failed validation.",
            details: ["/entities/0/geometry/outer_ring: self-intersection detected"],
          },
        };
        res.writeHead(422, { "content-type": "application/json" });
        res.end(JSON.stringify(errorResp));
        return;
      }
      res.writeHead(404);
      res.end();
    })
  );

  const app = createApp(makeTestConfig(mockProcessor.url));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(res.status, 422);
    const body = (await res.json()) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "ir_validation_failed");
    assert.deepEqual(body.error.details, [
      "/entities/0/geometry/outer_ring: self-intersection detected",
    ]);
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("POST /api/v1/process returns 503 when processor is unavailable", async () => {
  const app = createApp(makeTestConfig("http://127.0.0.1:59997"));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(res.status, 503);
    const body = (await res.json()) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "processor_unavailable");
  } finally {
    await apiServer.close();
  }
});

test("POST /api/v1/process returns 504 when processor exceeds processing timeout", async () => {
  const mockProcessor = await startHttpServer(
    http.createServer((_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify(buildSampleProcessorResponse("png")));
        }
      }, 300);
    })
  );

  const app = createApp(
    makeTestConfig(mockProcessor.url, { processorProcessTimeoutMs: 50 })
  );
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(res.status, 504);
    const body = (await res.json()) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "processor_timeout");
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("POST /api/v1/process returns 502 on invalid JSON or contract-invalid processor response", async () => {
  let mode: "bad_json" | "bad_contract" = "bad_json";
  const mockProcessor = await startHttpServer(
    http.createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      if (mode === "bad_json") {
        res.end("{not-valid-json");
        return;
      }
      const badPayload = buildSampleProcessorResponse("png");
      (badPayload.data.ir_document as unknown as Record<string, unknown>).schema_version = "99.0";
      res.end(JSON.stringify(badPayload));
    })
  );

  const app = createApp(makeTestConfig(mockProcessor.url));
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const badJsonRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(badJsonRes.status, 502);
    const badJsonBody = (await badJsonRes.json()) as ProcessingErrorResponse;
    assert.equal(badJsonBody.error.code, "processor_malformed_response");

    mode = "bad_contract";
    const badContractRes = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", VALID_PNG_BYTES, "plan.png", "image/png"),
    });
    assert.equal(badContractRes.status, 502);
    const badContractBody = (await badContractRes.json()) as ProcessingErrorResponse;
    assert.equal(badContractBody.error.code, "processor_malformed_response");
    assert.ok(badContractBody.error.details && badContractBody.error.details.length > 0);
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("Unexpected internal errors return sanitized 500 without leaking paths or stack traces", async () => {
  const testApp = express();
  testApp.post(
    "/api/v1/process",
    (req, _res, next) => {
      req.file = {
        fieldname: "file",
        originalname: "plan.png",
        encoding: "7bit",
        mimetype: "image/png",
        size: VALID_PNG_BYTES.length,
        buffer: VALID_PNG_BYTES,
      } as Express.Multer.File;
      next();
    },
    createProcessController({
      async processRasterImage() {
        throw new Error("ENOENT: /internal/secret/path/config.json");
      },
    })
  );
  testApp.use(errorHandler);

  const apiServer = await startHttpServer(http.createServer(testApp));
  try {
    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
    });
    assert.equal(res.status, 500);
    const text = await res.text();
    const body = JSON.parse(text) as ProcessingErrorResponse;
    assert.equal(body.success, false);
    assert.equal(body.error.code, "internal_error");
    assert.ok(!text.includes("/internal/secret/path"));
    assert.ok(!text.includes("Error:"));
  } finally {
    await apiServer.close();
  }
});

async function reserveFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address() as AddressInfo;
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
    srv.on("error", reject);
  });
}

async function waitForProcessorReady(baseUrl: string, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/health`);
      if (res.ok) {
        return;
      }
    } catch {
      // Retry until FastAPI finishes booting.
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`FastAPI processor at ${baseUrl} did not become ready within ${timeoutMs}ms`);
}

test("Live integration: Express POST /api/v1/process processes synthetic PNG via running FastAPI", async (t) => {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const processorDir = path.resolve(currentDir, "../../../services/processor");
  const unixPython = path.join(processorDir, ".venv/bin/python");
  const winPython = path.join(processorDir, ".venv/Scripts/python.exe");
  const pythonBin = existsSync(unixPython) ? unixPython : existsSync(winPython) ? winPython : null;

  if (!pythonBin) {
    t.skip("services/processor/.venv Python interpreter not found");
    return;
  }

  const port = await reserveFreePort();
  const processorUrl = `http://127.0.0.1:${port}`;
  const proc: ChildProcess = spawn(
    pythonBin,
    ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(port)],
    {
      cwd: processorDir,
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  const apiServer = await startHttpServer(
    http.createServer(createApp(makeTestConfig(processorUrl, { processorProcessTimeoutMs: 15_000 })))
  );

  try {
    await waitForProcessorReady(processorUrl);
    const pngBuffer = buildSyntheticFloorPlanPng(200, 150);

    const res = await fetch(`${apiServer.url}/api/v1/process`, {
      method: "POST",
      body: buildMultipartForm("file", pngBuffer, "live_plan.png", "image/png"),
    });

    assert.equal(res.status, 200);
    const body = await res.json();
    const validated = validateProcessSuccessResponse(body);
    assert.equal(validated.valid, true, validated.valid ? "" : validated.errors.join("; "));
    if (validated.valid) {
      assert.equal(validated.data.success, true);
      assert.equal(validated.data.data.summary.width_px, 200);
      assert.equal(validated.data.data.summary.height_px, 150);
      assert.equal(validated.data.data.summary.detected_format, "png");
      assert.ok(validated.data.data.summary.entity_count >= 1);
      assert.ok(validated.data.data.svg.includes("<svg"));
    }
  } finally {
    await apiServer.close();
    proc.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      proc.once("exit", () => resolve());
      setTimeout(() => {
        if (!proc.killed) {
          proc.kill("SIGKILL");
        }
        resolve();
      }, 2000);
    });
  }
});
