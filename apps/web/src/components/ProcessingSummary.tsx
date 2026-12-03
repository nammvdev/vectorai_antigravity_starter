"use client";

import type { ProcessingSummary as ProcessingSummaryType } from "@vectorai/contracts";

export interface ProcessingSummaryProps {
  summary: ProcessingSummaryType | null;
}

function formatOptional(value: string | number | undefined | null): string {
  if (value === undefined || value === null || value === "") {
    return "—";
  }
  return String(value);
}

export function ProcessingSummary({ summary }: ProcessingSummaryProps) {
  if (!summary) {
    return null;
  }

  const dimensionsText =
    typeof summary.width_px === "number" && typeof summary.height_px === "number"
      ? `${summary.width_px} × ${summary.height_px} px`
      : "—";

  const deskewText =
    typeof summary.deskew_applied === "boolean"
      ? summary.deskew_applied
        ? `Applied (${summary.deskew_angle_deg ?? 0}°)`
        : `Not applied (${summary.deskew_angle_deg ?? 0}°)`
      : "—";

  return (
    <section className="card" aria-label="Processing summary">
      <div className="card-header">
        <h3 className="card-title">Processing Summary</h3>
        <span
          className={
            summary.validation_passed ? "pill pill-ok" : "pill pill-err"
          }
        >
          {summary.validation_passed ? "Validation Passed" : "Validation Failed"}
        </span>
      </div>

      <dl className="summary-grid">
        <div className="summary-item">
          <dt>Dimensions</dt>
          <dd>
            <code>{dimensionsText}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Detected Format</dt>
          <dd>
            <code>{summary.detected_format?.toUpperCase() ?? "—"}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Entity Count</dt>
          <dd>
            <code>{formatOptional(summary.entity_count)}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Schema Version</dt>
          <dd>
            <code>{formatOptional(summary.schema_version)}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Units</dt>
          <dd>
            <code>{formatOptional(summary.units)}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Deskew</dt>
          <dd>
            <code>{deskewText}</code>
          </dd>
        </div>
        <div className="summary-item summary-item-wide">
          <dt>SVG viewBox</dt>
          <dd>
            <code>{formatOptional(summary.svg_viewbox)}</code>
          </dd>
        </div>
        <div className="summary-item summary-item-wide">
          <dt>Document ID</dt>
          <dd>
            <code>{formatOptional(summary.document_id)}</code>
          </dd>
        </div>
      </dl>
    </section>
  );
}
