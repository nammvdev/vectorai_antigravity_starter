import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import type {
  IRContractInfoResponse,
  ProcessorBridgeHealthResponse,
  ServiceHealthResponse,
} from "@vectorai/contracts";
import { createApp } from "./app.js";
import type { ApiConfig } from "./config.js";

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

test("GET /health returns 200 and expected service contract", async () => {
  const config: ApiConfig = {
    port: 0,
    corsOrigin: "http://localhost:3000",
    processorUrl: "http://127.0.0.1:59999",
    processorTimeoutMs: 500,
    version: "0.1.0",
  };
  const app = createApp(config);
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/health`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as ServiceHealthResponse;
    assert.equal(body.status, "ok");
    assert.equal(body.service, "api");
    assert.equal(body.milestone, "mvp-0");
    assert.equal(typeof body.timestamp, "string");
  } finally {
    await apiServer.close();
  }
});

test("GET /api/contracts/ir returns IR v1.0 schema metadata", async () => {
  const config: ApiConfig = {
    port: 0,
    corsOrigin: "http://localhost:3000",
    processorUrl: "http://127.0.0.1:59999",
    processorTimeoutMs: 500,
    version: "0.1.0",
  };
  const app = createApp(config);
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/api/contracts/ir`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as IRContractInfoResponse;
    assert.equal(body.schema_version, "1.0");
    assert.equal(body.coordinate_system, "cartesian_y_up");
    assert.ok(body.supported_entity_types.includes("line"));
  } finally {
    await apiServer.close();
  }
});

test("GET /health/processor connects to processor /health endpoint", async () => {
  const mockProcessor = await startHttpServer(
    http.createServer((req, res) => {
      if (req.url === "/health") {
        const payload: ServiceHealthResponse = {
          status: "ok",
          service: "processor",
          version: "0.1.0",
          milestone: "mvp-0",
          timestamp: new Date().toISOString(),
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
        return;
      }
      res.writeHead(404);
      res.end();
    })
  );

  const config: ApiConfig = {
    port: 0,
    corsOrigin: "http://localhost:3000",
    processorUrl: mockProcessor.url,
    processorTimeoutMs: 1000,
    version: "0.1.0",
  };
  const app = createApp(config);
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/health/processor`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as ProcessorBridgeHealthResponse;
    assert.equal(body.status, "ok");
    assert.equal(body.api.service, "api");
    assert.equal(body.processor?.service, "processor");
  } finally {
    await apiServer.close();
    await mockProcessor.close();
  }
});

test("GET /health/processor returns 503 degraded when processor is unreachable", async () => {
  const config: ApiConfig = {
    port: 0,
    corsOrigin: "http://localhost:3000",
    processorUrl: "http://127.0.0.1:59998",
    processorTimeoutMs: 300,
    version: "0.1.0",
  };
  const app = createApp(config);
  const apiServer = await startHttpServer(http.createServer(app));

  try {
    const res = await fetch(`${apiServer.url}/health/processor`);
    assert.equal(res.status, 503);
    const body = (await res.json()) as ProcessorBridgeHealthResponse;
    assert.equal(body.status, "degraded");
    assert.equal(body.processor, null);
    assert.ok(body.error);
  } finally {
    await apiServer.close();
  }
});
