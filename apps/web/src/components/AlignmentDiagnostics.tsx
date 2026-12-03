"use client";

import type { OverlayMappingResult } from "@/lib/overlayMapping";

export interface AlignmentDiagnosticsProps {
  mapping: OverlayMappingResult;
  rawSvgViewBox?: string | null;
  naturalRasterSize?: { width: number; height: number } | null;
}

function mappingPill(mapping: OverlayMappingResult): {
  label: string;
  className: string;
} {
  if (mapping.kind === "direct_identity") {
    return { label: "Direct Identity", className: "pill pill-ok" };
  }
  if (mapping.kind === "transformed") {
    return { label: "Transformed Mapping", className: "pill pill-accent" };
  }
  if (mapping.kind === "incompatible") {
    return { label: "Incompatible", className: "pill pill-err" };
  }
  return { label: "Pending", className: "pill pill-muted" };
}

export function AlignmentDiagnostics({
  mapping,
  rawSvgViewBox,
  naturalRasterSize,
}: AlignmentDiagnosticsProps) {
  const pill = mappingPill(mapping);

  const rasterDimText =
    mapping.rasterWidth && mapping.rasterHeight
      ? `${mapping.rasterWidth} × ${mapping.rasterHeight} px`
      : naturalRasterSize
      ? `${naturalRasterSize.width} × ${naturalRasterSize.height} px`
      : "—";

  const viewBoxDimText = mapping.viewBox
    ? `${mapping.viewBox.width} × ${mapping.viewBox.height}`
    : "—";

  const compatibilityText =
    mapping.kind === "pending"
      ? "Pending SVG"
      : mapping.compatible
      ? "Compatible"
      : "Incompatible";

  return (
    <section className="card" aria-label="Overlay alignment diagnostics">
      <div className="card-header">
        <div>
          <h3 className="card-title">Overlay Alignment Diagnostics</h3>
          <p className="muted-caption">{mapping.reason}</p>
        </div>
        <span className={pill.className} data-testid="alignment-status-pill">
          {pill.label}
        </span>
      </div>

      <dl className="summary-grid">
        <div className="summary-item">
          <dt>Original Raster</dt>
          <dd>
            <code>{rasterDimText}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>SVG viewBox</dt>
          <dd>
            <code>{rawSvgViewBox ?? "—"}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>viewBox Size</dt>
          <dd>
            <code>{viewBoxDimText}</code>
          </dd>
        </div>
        <div className="summary-item">
          <dt>Dimensions Compatible</dt>
          <dd>
            <code>{compatibilityText}</code>
          </dd>
        </div>
        <div className="summary-item summary-item-wide">
          <dt>Computed Coordinate Mapping</dt>
          <dd>
            <code>{mapping.mappingSummary}</code>
          </dd>
        </div>
      </dl>
    </section>
  );
}
