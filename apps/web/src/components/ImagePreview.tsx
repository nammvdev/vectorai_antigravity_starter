"use client";

import { useEffect, useState } from "react";
import { formatFileSize } from "@/lib/fileValidation";
import {
  MAX_VIEWPORT_SCALE,
  MIN_VIEWPORT_SCALE,
  type ViewportState,
} from "@/lib/overlayMapping";
import { useObjectUrl } from "@/lib/useObjectUrl";

export interface ImagePreviewProps {
  file: File | null;
  imageUrl?: string | null;
  viewport?: ViewportState;
  onViewportChange?: (next: ViewportState) => void;
  onRasterNaturalSize?: (width: number, height: number) => void;
}

export function ImagePreview({
  file,
  imageUrl,
  viewport,
  onViewportChange,
  onRasterNaturalSize,
}: ImagePreviewProps) {
  const internalUrl = useObjectUrl(imageUrl === undefined ? file : null);
  const resolvedUrl = imageUrl !== undefined ? imageUrl : internalUrl;

  const [localZoomPercent, setLocalZoomPercent] = useState<number | "fit">("fit");
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setLoadFailed(false);
    if (!viewport) {
      setLocalZoomPercent("fit");
    }
  }, [file, resolvedUrl, viewport]);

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
    <section className="card preview-card" aria-label="Original raster preview">
      <div className="card-header">
        <div>
          <h3 className="card-title">Original Raster</h3>
          <p className="muted-caption">
            {file ? `${file.name} · ${formatFileSize(file.size)}` : "No image selected"}
          </p>
        </div>
        {resolvedUrl && !loadFailed && (
          <div className="zoom-controls" aria-label="Raster zoom controls">
            <button
              type="button"
              className="button button-sm"
              onClick={zoomOut}
              aria-label="Zoom out raster"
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
              aria-label="Zoom in raster"
            >
              +
            </button>
          </div>
        )}
      </div>

      <div className="preview-viewport preview-viewport-raster">
        {!file || !resolvedUrl ? (
          <div className="preview-placeholder">
            Select a PNG or JPEG floor plan to preview the original raster image.
          </div>
        ) : loadFailed ? (
          <div className="error-box">
            Unable to render a browser preview for this file. You can still submit
            it for server validation or choose another image.
          </div>
        ) : (
          <img
            src={resolvedUrl}
            alt={`Original raster preview of ${file.name}`}
            className={isFitMode ? "preview-img-fit" : "preview-img-zoom"}
            style={
              isFitMode
                ? undefined
                : { width: `${zoomWidthPercent}%`, maxWidth: "none", maxHeight: "none" }
            }
            onLoad={(e) => {
              const target = e.currentTarget;
              if (target.naturalWidth > 0 && target.naturalHeight > 0) {
                onRasterNaturalSize?.(target.naturalWidth, target.naturalHeight);
              }
            }}
            onError={() => setLoadFailed(true)}
          />
        )}
      </div>
    </section>
  );
}
