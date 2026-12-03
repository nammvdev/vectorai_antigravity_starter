"use client";

import { useEffect, useMemo, useState } from "react";
import { createSvgBlob, triggerSvgDownload } from "@/lib/fileValidation";
import {
  MAX_VIEWPORT_SCALE,
  MIN_VIEWPORT_SCALE,
  type ViewportState,
} from "@/lib/overlayMapping";
import { parseSvgViewBox } from "@/lib/svgViewBox";
import { useObjectUrl } from "@/lib/useObjectUrl";

export interface SVGPreviewProps {
  svg: string | null;
  svgUrl?: string | null;
  originalFilename?: string;
  isLoading: boolean;
  svgViewBox?: string | null;
  viewport?: ViewportState;
  onViewportChange?: (next: ViewportState) => void;
}

export function SVGPreview({
  svg,
  svgUrl,
  originalFilename,
  isLoading,
  svgViewBox,
  viewport,
  onViewportChange,
}: SVGPreviewProps) {
  const internalBlob = useMemo(
    () => (svgUrl === undefined && svg ? createSvgBlob(svg) : null),
    [svgUrl, svg]
  );
  const internalUrl = useObjectUrl(internalBlob);
  const resolvedUrl = svgUrl !== undefined ? svgUrl : internalUrl;

  const [localZoomPercent, setLocalZoomPercent] = useState<number | "fit">("fit");
  const [renderFailed, setRenderFailed] = useState(false);

  useEffect(() => {
    setRenderFailed(false);
    if (!viewport) {
      setLocalZoomPercent("fit");
    }
  }, [svg, resolvedUrl, viewport]);

  const isControlled = Boolean(viewport && onViewportChange);

  const zoomIn = () => {
    if (viewport && onViewportChange) {
      const nextScale = Math.min(MAX_VIEWPORT_SCALE, viewport.scale * 1.25);
      onViewportChange({ ...viewport, scale: nextScale, isFit: false });
      return;
    }
    setLocalZoomPercent((prev) => (prev === "fit" ? 125 : Math.min(300, prev + 25)));
  };

  const zoomOut = () => {
    if (viewport && onViewportChange) {
      const nextScale = Math.max(MIN_VIEWPORT_SCALE, viewport.scale / 1.25);
      onViewportChange({ ...viewport, scale: nextScale, isFit: false });
      return;
    }
    setLocalZoomPercent((prev) => (prev === "fit" ? 75 : Math.max(25, prev - 25)));
  };

  const resetFit = () => {
    if (viewport && onViewportChange) {
      onViewportChange({ scale: 1, offsetX: 0, offsetY: 0, isFit: true });
      return;
    }
    setLocalZoomPercent("fit");
  };

  const handleDownload = () => {
    if (!svg) return;
    triggerSvgDownload(svg, originalFilename);
  };

  const parsedViewBox = useMemo(
    () => parseSvgViewBox(svgViewBox),
    [svgViewBox]
  );

  const aspectRatioStyle = parsedViewBox
    ? { aspectRatio: `${parsedViewBox.width} / ${parsedViewBox.height}` }
    : undefined;

  const hasMalformedViewBox =
    Boolean(svg) &&
    svgViewBox !== undefined &&
    svgViewBox !== null &&
    parsedViewBox === null;

  const isFitMode = isControlled ? viewport!.isFit : localZoomPercent === "fit";
  const zoomLabel = isControlled
    ? viewport!.isFit
      ? "Fit"
      : `${Math.round(viewport!.scale * 100)}%`
    : localZoomPercent === "fit"
    ? "Fit"
    : `${localZoomPercent}%`;
  const zoomWidthPercent = isControlled
    ? Math.round(viewport!.scale * 100)
    : localZoomPercent === "fit"
    ? 100
    : localZoomPercent;

  return (
    <section className="card preview-card" aria-label="Generated SVG vector preview">
      <div className="card-header">
        <div>
          <h3 className="card-title">Generated Vector SVG</h3>
          <p className="muted-caption">
            {svg
              ? "Isolated Blob preview of backend-validated SVG"
              : "Process a floor plan to generate vector SVG"}
          </p>
        </div>

        <div className="action-row">
          {resolvedUrl && !renderFailed && !hasMalformedViewBox && (
            <div className="zoom-controls" aria-label="SVG zoom controls">
              <button
                type="button"
                className="button button-sm"
                onClick={zoomOut}
                aria-label="Zoom out SVG"
              >
                −
              </button>
              <button
                type="button"
                className="button button-sm"
                onClick={resetFit}
              >
                {zoomLabel}
              </button>
              <button
                type="button"
                className="button button-sm"
                onClick={zoomIn}
                aria-label="Zoom in SVG"
              >
                +
              </button>
            </div>
          )}

          <button
            type="button"
            className="button button-primary button-sm"
            onClick={handleDownload}
            disabled={!svg || isLoading}
          >
            Download SVG
          </button>
        </div>
      </div>

      <div className="preview-viewport preview-viewport-svg">
        {isLoading ? (
          <div className="preview-placeholder" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>Generating structured SVG from detected geometry...</span>
          </div>
        ) : !svg || !resolvedUrl ? (
          <div className="preview-placeholder">
            Vector SVG preview will appear here after processing completes.
          </div>
        ) : renderFailed || hasMalformedViewBox ? (
          <div className="error-box">
            {hasMalformedViewBox
              ? "SVG viewBox metadata is missing or invalid; refusing to substitute unrelated raster dimensions."
              : "SVG could not be rendered in preview. You can still download the raw SVG file or inspect the IR v1.0 JSON below."}
          </div>
        ) : (
          <img
            src={resolvedUrl}
            alt="Generated SVG vector floor plan preview"
            className={isFitMode ? "preview-img-fit" : "preview-img-zoom"}
            style={
              isFitMode
                ? aspectRatioStyle
                : {
                    ...aspectRatioStyle,
                    width: `${zoomWidthPercent}%`,
                    maxWidth: "none",
                    maxHeight: "none",
                  }
            }
            onError={() => setRenderFailed(true)}
          />
        )}
      </div>
    </section>
  );
}
