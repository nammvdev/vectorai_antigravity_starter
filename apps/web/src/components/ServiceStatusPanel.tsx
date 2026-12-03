"use client";

import { useCallback, useEffect, useState } from "react";
import type {
  IRContractInfoResponse,
  ProcessorBridgeHealthResponse,
} from "@vectorai/contracts";
import { getApiBaseUrl } from "@/lib/processApi";

function statusClass(status: string | undefined): string {
  if (status === "ok") return "pill pill-ok";
  if (status === "degraded") return "pill pill-degraded";
  return "pill pill-err";
}

export interface ServiceStatusPanelProps {
  compact?: boolean;
}

export function ServiceStatusPanel({ compact = false }: ServiceStatusPanelProps) {
  const apiBaseUrl = getApiBaseUrl();
  const [loading, setLoading] = useState<boolean>(true);
  const [bridgeHealth, setBridgeHealth] =
    useState<ProcessorBridgeHealthResponse | null>(null);
  const [irInfo, setIrInfo] = useState<IRContractInfoResponse | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const checkServices = useCallback(async () => {
    setLoading(true);
    setFetchError(null);

    try {
      const [healthRes, irRes] = await Promise.all([
        fetch(`${apiBaseUrl}/health/processor`, { cache: "no-store" }),
        fetch(`${apiBaseUrl}/api/contracts/ir`, { cache: "no-store" }),
      ]);

      const healthJson =
        (await healthRes.json()) as ProcessorBridgeHealthResponse;
      setBridgeHealth(healthJson);

      if (irRes.ok) {
        const irJson = (await irRes.json()) as IRContractInfoResponse;
        setIrInfo(irJson);
      }
    } catch (err) {
      setBridgeHealth(null);
      setFetchError(
        err instanceof Error
          ? err.message
          : "Unable to reach Express API service"
      );
    } finally {
      setLoading(false);
    }
  }, [apiBaseUrl]);

  useEffect(() => {
    void checkServices();
  }, [checkServices]);

  const apiHealth = bridgeHealth?.api ?? null;
  const processorHealth = bridgeHealth?.processor ?? null;

  return (
    <>
      {!compact && (
        <div className="header">
          <div>
            <span className="badge">MVP 0 — Foundation</span>
            <h1>VectorAI Architecture Workbench</h1>
            <p className="subtitle">
              Human-in-the-loop technical drawing to SVG platform. Priority:
              geometric accuracy, explicit provenance, and deterministic
              validation.
            </p>
          </div>
          <button
            type="button"
            className="button"
            onClick={() => void checkServices()}
            disabled={loading}
          >
            {loading ? "Checking..." : "Refresh Health"}
          </button>
        </div>
      )}

      {compact && (
        <div className="card-header" style={{ marginBottom: 12 }}>
          <span className="section-title" style={{ marginBottom: 0 }}>
            Service Diagnostics
          </span>
          <button
            type="button"
            className="button button-sm"
            onClick={() => void checkServices()}
            disabled={loading}
          >
            {loading ? "Checking..." : "Refresh Health"}
          </button>
        </div>
      )}

      {fetchError && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header">
            <span className="card-title">API Connectivity</span>
            <span className="pill pill-err">unreachable</span>
          </div>
          <div className="error-box">
            Failed to connect to Express API at <code>{apiBaseUrl}</code>:{" "}
            {fetchError}
          </div>
        </div>
      )}

      <div className="grid">
        <section className="card">
          <div className="card-header">
            <span className="card-title">Web Frontend (Next.js)</span>
            <span className="pill pill-ok">ok</span>
          </div>
          <div className="meta">
            <div>
              Port: <code>3000</code>
            </div>
            <div>
              Configured API: <code>{apiBaseUrl}</code>
            </div>
            <div>
              Mode: <code>App Router + TypeScript</code>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <span className="card-title">Application API (Express)</span>
            <span className={statusClass(apiHealth?.status)}>
              {apiHealth?.status ?? (loading ? "checking" : "offline")}
            </span>
          </div>
          <div className="meta">
            <div>
              Endpoint: <code>GET {apiBaseUrl}/health</code>
            </div>
            <div>
              Version: <code>{apiHealth?.version ?? "—"}</code>
            </div>
            <div>
              Uptime:{" "}
              <code>
                {apiHealth?.uptime_seconds !== undefined
                  ? `${apiHealth.uptime_seconds}s`
                  : "—"}
              </code>
            </div>
          </div>
        </section>

        <section className="card">
          <div className="card-header">
            <span className="card-title">Geometry Processor (FastAPI)</span>
            <span className={statusClass(processorHealth?.status)}>
              {processorHealth?.status ?? (loading ? "checking" : "offline")}
            </span>
          </div>
          <div className="meta">
            <div>
              Bridge: <code>GET {apiBaseUrl}/health/processor</code>
            </div>
            <div>
              Python:{" "}
              <code>
                {String(processorHealth?.details?.python_version ?? "—")}
              </code>
            </div>
            <div>
              AI / Geometry Engine:{" "}
              <code>disabled in MVP 0</code>
            </div>
          </div>
          {bridgeHealth?.error && (
            <div className="error-box">{bridgeHealth.error}</div>
          )}
        </section>
      </div>

      <section className="card">
        <div className="section-title">
          Shared Internal Representation (IR) Contract
        </div>
        <div className="meta">
          <div>
            Schema Version:{" "}
            <code>{irInfo?.schema_version ?? "1.0"}</code>
          </div>
          <div>
            Coordinate System:{" "}
            <code>{irInfo?.coordinate_system ?? "cartesian_y_up"}</code>
          </div>
        </div>
        {irInfo && (
          <>
            <div className="chip-list">
              {irInfo.supported_entity_types.map((entityType) => (
                <span key={entityType} className="chip">
                  {entityType}
                </span>
              ))}
            </div>
          </>
        )}
      </section>
    </>
  );
}
