"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProcessSuccessResponse } from "@vectorai/contracts";
import { createSvgBlob, validateImageFile } from "@/lib/fileValidation";
import {
  computeOverlayMapping,
  type ViewportState,
} from "@/lib/overlayMapping";
import { ProcessApiError, processFloorPlan } from "@/lib/processApi";
import { useObjectUrl } from "@/lib/useObjectUrl";
import { AlignmentDiagnostics } from "./AlignmentDiagnostics";
import { ImagePreview } from "./ImagePreview";
import { IRInspector } from "./IRInspector";
import { OverlayViewport } from "./OverlayViewport";
import { ProcessingSummary } from "./ProcessingSummary";
import { ServiceStatusPanel } from "./ServiceStatusPanel";
import { SVGPreview } from "./SVGPreview";
import { UploadPanel, type WorkbenchStatus } from "./UploadPanel";

type PreviewMode = "split" | "raster" | "svg" | "overlay";

interface ApiErrorDisplay {
  code: string;
  message: string;
  details?: string[] | null;
}

const DEFAULT_VIEWPORT: ViewportState = {
  scale: 1,
  offsetX: 0,
  offsetY: 0,
  isFit: true,
};

export function Workbench() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [status, setStatus] = useState<WorkbenchStatus>("empty");
  const [result, setResult] = useState<ProcessSuccessResponse | null>(null);
  const [apiError, setApiError] = useState<ApiErrorDisplay | null>(null);
  const [previewMode, setPreviewMode] = useState<PreviewMode>("split");
  const [showHealth, setShowHealth] = useState(false);

  const [viewport, setViewport] = useState<ViewportState>(DEFAULT_VIEWPORT);
  const [vectorVisible, setVectorVisible] = useState(true);
  const [vectorOpacity, setVectorOpacity] = useState(50);
  const [naturalRasterSize, setNaturalRasterSize] = useState<{
    width: number;
    height: number;
  } | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  // Maintain one Blob URL per selected raster and one per generated SVG across view mode switches.
  const rasterUrl = useObjectUrl(selectedFile);
  const svgBlob = useMemo(
    () => (result?.data.svg ? createSvgBlob(result.data.svg) : null),
    [result?.data.svg]
  );
  const svgUrl = useObjectUrl(svgBlob);

  const rasterWidth = result?.data.summary.width_px ?? naturalRasterSize?.width ?? null;
  const rasterHeight = result?.data.summary.height_px ?? naturalRasterSize?.height ?? null;

  const overlayMapping = useMemo(
    () =>
      computeOverlayMapping({
        rasterWidth,
        rasterHeight,
        svgViewBox: result?.data.summary.svg_viewbox ?? null,
        rasterToDocument:
          result?.data.ir_document.document.transforms?.raster_to_document ?? null,
      }),
    [rasterWidth, rasterHeight, result]
  );

  const handleRasterNaturalSize = useCallback((width: number, height: number) => {
    setNaturalRasterSize((prev) =>
      prev && prev.width === width && prev.height === height
        ? prev
        : { width, height }
    );
  }, []);

  const handleSelectFile = (file: File) => {
    abortControllerRef.current?.abort();
    setResult(null);
    setApiError(null);
    setNaturalRasterSize(null);
    setViewport(DEFAULT_VIEWPORT);

    const validation = validateImageFile(file);
    setSelectedFile(file);
    if (!validation.valid) {
      setValidationError(validation.message);
      setStatus("error");
      return;
    }

    setValidationError(null);
    setStatus("ready");
  };

  const handleClearFile = () => {
    abortControllerRef.current?.abort();
    setSelectedFile(null);
    setValidationError(null);
    setResult(null);
    setApiError(null);
    setNaturalRasterSize(null);
    setViewport(DEFAULT_VIEWPORT);
    setStatus("empty");
  };

  const handleProcess = async () => {
    if (!selectedFile || validationError || status === "processing") {
      return;
    }

    abortControllerRef.current?.abort();
    const controller = new AbortController();
    abortControllerRef.current = controller;

    setStatus("processing");
    setApiError(null);
    setResult(null);

    try {
      const response = await processFloorPlan(selectedFile, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) {
        return;
      }
      setResult(response);
      setStatus("success");
    } catch (err) {
      if (controller.signal.aborted) {
        return;
      }
      if (err instanceof ProcessApiError) {
        setApiError({
          code: err.code,
          message: err.message,
          details: err.details,
        });
      } else {
        setApiError({
          code: "unexpected_error",
          message: "An unexpected error occurred while processing the floor plan.",
        });
      }
      setStatus("error");
    }
  };

  return (
    <div className="workbench-stack">
      <header className="header">
        <div>
          <span className="badge">MVP 2.2B — Overlay Workbench</span>
          <h1>VectorAI Floor-Plan Conversion Workbench</h1>
          <p className="subtitle">
            Upload a raster floor plan (PNG or JPEG), run deterministic line and
            contour vectorization via Express &amp; FastAPI, inspect synchronized
            raster/vector overlay alignment, and export structured SVG.
          </p>
        </div>
        <button
          type="button"
          className="button"
          aria-expanded={showHealth}
          onClick={() => setShowHealth((prev) => !prev)}
        >
          {showHealth ? "Hide Service Health" : "Service Health"}
        </button>
      </header>

      {showHealth && (
        <div className="health-drawer">
          <ServiceStatusPanel compact />
        </div>
      )}

      <UploadPanel
        selectedFile={selectedFile}
        validationError={validationError}
        status={status}
        onSelectFile={handleSelectFile}
        onClearFile={handleClearFile}
        onProcess={() => void handleProcess()}
      />

      {apiError && (
        <section className="card error-banner" role="alert">
          <div className="card-header">
            <h3 className="card-title">Processing Failed</h3>
            <code className="pill pill-err">{apiError.code}</code>
          </div>
          <p className="error-message">{apiError.message}</p>
          {apiError.details && apiError.details.length > 0 && (
            <ul className="error-details-list">
              {apiError.details.map((detail, index) => (
                <li key={`${detail}-${index}`}>
                  <code>{detail}</code>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section aria-label="Preview controls" className="preview-toolbar">
        <span className="section-title" style={{ marginBottom: 0 }}>
          2. Inspection Viewports
        </span>
        <div className="view-toggle" role="group" aria-label="Viewport layout">
          <button
            type="button"
            className={`button button-sm ${previewMode === "split" ? "button-active" : ""}`}
            onClick={() => setPreviewMode("split")}
          >
            Side by Side
          </button>
          <button
            type="button"
            className={`button button-sm ${previewMode === "raster" ? "button-active" : ""}`}
            onClick={() => setPreviewMode("raster")}
          >
            Original Raster
          </button>
          <button
            type="button"
            className={`button button-sm ${previewMode === "svg" ? "button-active" : ""}`}
            onClick={() => setPreviewMode("svg")}
          >
            Vector SVG
          </button>
          <button
            type="button"
            className={`button button-sm ${previewMode === "overlay" ? "button-active" : ""}`}
            onClick={() => setPreviewMode("overlay")}
          >
            Overlay
          </button>
        </div>
      </section>

      {previewMode === "overlay" ? (
        <OverlayViewport
          rasterUrl={rasterUrl}
          rasterFilename={selectedFile?.name}
          svg={result?.data.svg ?? null}
          svgUrl={svgUrl}
          isLoading={status === "processing"}
          mapping={overlayMapping}
          viewport={viewport}
          onViewportChange={setViewport}
          vectorVisible={vectorVisible}
          onToggleVectorVisible={setVectorVisible}
          vectorOpacity={vectorOpacity}
          onVectorOpacityChange={setVectorOpacity}
          onRasterNaturalSize={handleRasterNaturalSize}
        />
      ) : (
        <div
          className={
            previewMode === "split" ? "preview-grid-split" : "preview-grid-single"
          }
        >
          {(previewMode === "split" || previewMode === "raster") && (
            <ImagePreview
              file={selectedFile}
              imageUrl={rasterUrl}
              viewport={viewport}
              onViewportChange={setViewport}
              onRasterNaturalSize={handleRasterNaturalSize}
            />
          )}
          {(previewMode === "split" || previewMode === "svg") && (
            <SVGPreview
              svg={result?.data.svg ?? null}
              svgUrl={svgUrl}
              originalFilename={selectedFile?.name}
              isLoading={status === "processing"}
              svgViewBox={result?.data.summary.svg_viewbox ?? null}
              viewport={viewport}
              onViewportChange={setViewport}
            />
          )}
        </div>
      )}

      {(result || previewMode === "overlay") && (
        <AlignmentDiagnostics
          mapping={overlayMapping}
          rawSvgViewBox={result?.data.summary.svg_viewbox ?? null}
          naturalRasterSize={naturalRasterSize}
        />
      )}

      {result && (
        <>
          <ProcessingSummary summary={result.data.summary} />
          <IRInspector irDocument={result.data.ir_document} />
        </>
      )}
    </div>
  );
}
