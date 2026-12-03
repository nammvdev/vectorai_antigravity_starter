"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { triggerSvgDownload } from "@/lib/fileValidation";
import {
  computeFitViewport,
  zoomViewportAtPoint,
  type OverlayMappingResult,
  type ViewportState,
} from "@/lib/overlayMapping";

export interface OverlayViewportProps {
  rasterUrl: string | null;
  rasterFilename?: string;
  svg: string | null;
  svgUrl: string | null;
  isLoading: boolean;
  mapping: OverlayMappingResult;
  viewport: ViewportState;
  onViewportChange: (next: ViewportState) => void;
  vectorVisible: boolean;
  onToggleVectorVisible: (visible: boolean) => void;
  vectorOpacity: number;
  onVectorOpacityChange: (opacity: number) => void;
  onRasterNaturalSize?: (width: number, height: number) => void;
}

export function OverlayViewport({
  rasterUrl,
  rasterFilename,
  svg,
  svgUrl,
  isLoading,
  mapping,
  viewport,
  onViewportChange,
  vectorVisible,
  onToggleVectorVisible,
  vectorOpacity,
  onVectorOpacityChange,
  onRasterNaturalSize,
}: OverlayViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startOffsetX: number;
    startOffsetY: number;
    currentOffsetX: number;
    currentOffsetY: number;
    scale: number;
  } | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [rasterFailed, setRasterFailed] = useState(false);
  const [svgFailed, setSvgFailed] = useState(false);

  const refWidth = mapping.rasterWidth ?? mapping.viewBox?.width ?? 0;
  const refHeight = mapping.rasterHeight ?? mapping.viewBox?.height ?? 0;

  useEffect(() => {
    setRasterFailed(false);
  }, [rasterUrl]);

  useEffect(() => {
    setSvgFailed(false);
  }, [svgUrl]);

  const applyFitToContainer = () => {
    const el = containerRef.current;
    if (!el || refWidth <= 0 || refHeight <= 0) {
      onViewportChange({ scale: 1, offsetX: 0, offsetY: 0, isFit: true });
      return;
    }
    const rect = el.getBoundingClientRect();
    const vw = rect.width > 0 ? rect.width : el.clientWidth;
    const vh = rect.height > 0 ? rect.height : el.clientHeight;
    onViewportChange(
      computeFitViewport({
        viewportWidth: vw,
        viewportHeight: vh,
        contentWidth: refWidth,
        contentHeight: refHeight,
      })
    );
  };

  // Recompute fit on initial mount and container resize when isFit is active.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !viewport.isFit || refWidth <= 0 || refHeight <= 0) {
      return;
    }

    const syncFit = (vw: number, vh: number) => {
      if (vw <= 0 || vh <= 0) return;
      const next = computeFitViewport({
        viewportWidth: vw,
        viewportHeight: vh,
        contentWidth: refWidth,
        contentHeight: refHeight,
      });
      if (
        Math.abs(next.scale - viewport.scale) > 1e-6 ||
        Math.abs(next.offsetX - viewport.offsetX) > 1e-3 ||
        Math.abs(next.offsetY - viewport.offsetY) > 1e-3
      ) {
        onViewportChange(next);
      }
    };

    const rect = el.getBoundingClientRect();
    syncFit(
      rect.width > 0 ? rect.width : el.clientWidth,
      rect.height > 0 ? rect.height : el.clientHeight
    );

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      syncFit(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [
    viewport.isFit,
    viewport.scale,
    viewport.offsetX,
    viewport.offsetY,
    refWidth,
    refHeight,
    onViewportChange,
  ]);

  // Keep stage DOM transform synced when React viewport state updates.
  useEffect(() => {
    if (stageRef.current && !dragRef.current) {
      stageRef.current.style.transform = `translate3d(${viewport.offsetX}px, ${viewport.offsetY}px, 0) scale(${viewport.scale})`;
    }
  }, [viewport]);

  // Non-passive wheel listener for cursor-anchored zoom without scrolling the page.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleWheel = (event: WheelEvent) => {
      if (refWidth <= 0 || refHeight <= 0) return;
      event.preventDefault();
      const rect = el.getBoundingClientRect();
      const anchorX = event.clientX - rect.left;
      const anchorY = event.clientY - rect.top;
      const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
      onViewportChange(zoomViewportAtPoint(viewport, { factor, anchorX, anchorY }));
    };

    el.addEventListener("wheel", handleWheel, { passive: false });
    return () => el.removeEventListener("wheel", handleWheel);
  }, [viewport, refWidth, refHeight, onViewportChange]);

  const zoomByCenter = (factor: number) => {
    const el = containerRef.current;
    const vw = el ? el.clientWidth || el.getBoundingClientRect().width : 800;
    const vh = el ? el.clientHeight || el.getBoundingClientRect().height : 460;
    onViewportChange(
      zoomViewportAtPoint(viewport, {
        factor,
        anchorX: vw / 2,
        anchorY: vh / 2,
      })
    );
  };

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (
      (typeof event.button === "number" && event.button !== 0) ||
      !rasterUrl ||
      refWidth <= 0 ||
      refHeight <= 0
    ) {
      return;
    }
    const pointerId = event.pointerId ?? 0;
    event.currentTarget.setPointerCapture?.(pointerId);
    dragRef.current = {
      pointerId,
      startClientX: event.clientX ?? 0,
      startClientY: event.clientY ?? 0,
      startOffsetX: viewport.offsetX,
      startOffsetY: viewport.offsetY,
      currentOffsetX: viewport.offsetX,
      currentOffsetY: viewport.offsetY,
      scale: viewport.scale,
    };
    setIsDragging(true);
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const pointerId = event.pointerId ?? 0;
    if (!drag || drag.pointerId !== pointerId) {
      return;
    }
    const nextX = drag.startOffsetX + ((event.clientX ?? 0) - drag.startClientX);
    const nextY = drag.startOffsetY + ((event.clientY ?? 0) - drag.startClientY);
    drag.currentOffsetX = nextX;
    drag.currentOffsetY = nextY;
    if (stageRef.current) {
      stageRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0) scale(${drag.scale})`;
    }
  };

  const finishDrag = (event: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const pointerId = event.pointerId ?? 0;
    if (!drag || drag.pointerId !== pointerId) {
      return;
    }
    dragRef.current = null;
    setIsDragging(false);
    event.currentTarget.releasePointerCapture?.(pointerId);
    if (
      drag.currentOffsetX !== drag.startOffsetX ||
      drag.currentOffsetY !== drag.startOffsetY
    ) {
      onViewportChange({
        scale: drag.scale,
        offsetX: drag.currentOffsetX,
        offsetY: drag.currentOffsetY,
        isFit: false,
      });
    }
  };

  const zoomPercentLabel = `${Math.round(viewport.scale * 100)}%`;
  const canRenderSvgLayer =
    Boolean(svgUrl) && vectorVisible && mapping.compatible && !svgFailed && mapping.viewBox !== null;

  return (
    <section className="card preview-card" aria-label="Shared raster and vector overlay viewport">
      <div className="card-header">
        <div>
          <h3 className="card-title">Shared Raster / Vector Overlay</h3>
          <p className="muted-caption">
            {rasterFilename
              ? `${rasterFilename} · Drag to pan · Scroll to zoom`
              : "Upload and process a floor plan to inspect overlay alignment"}
          </p>
        </div>

        <div className="action-row">
          <button
            type="button"
            className={`button button-sm ${vectorVisible ? "button-active" : ""}`}
            aria-pressed={vectorVisible}
            onClick={() => onToggleVectorVisible(!vectorVisible)}
            disabled={!svgUrl}
          >
            {vectorVisible ? "Vector: Visible" : "Vector: Hidden"}
          </button>

          <label className="opacity-control">
            <span className="muted-caption" style={{ marginTop: 0 }}>
              Opacity {vectorOpacity}%
            </span>
            <input
              type="range"
              min={0}
              max={100}
              value={vectorOpacity}
              aria-label="Vector overlay opacity"
              onChange={(e) => onVectorOpacityChange(Number(e.target.value))}
              disabled={!svgUrl || !vectorVisible}
            />
          </label>

          <div className="zoom-controls" aria-label="Overlay zoom controls">
            <button
              type="button"
              className="button button-sm"
              onClick={() => zoomByCenter(1 / 1.25)}
              aria-label="Zoom out overlay"
              disabled={!rasterUrl}
            >
              −
            </button>
            <span className="chip" data-testid="overlay-zoom-label">
              {viewport.isFit ? `Fit (${zoomPercentLabel})` : zoomPercentLabel}
            </span>
            <button
              type="button"
              className="button button-sm"
              onClick={() => zoomByCenter(1.25)}
              aria-label="Zoom in overlay"
              disabled={!rasterUrl}
            >
              +
            </button>
            <button
              type="button"
              className="button button-sm"
              onClick={applyFitToContainer}
              disabled={!rasterUrl}
            >
              Fit to View
            </button>
            <button
              type="button"
              className="button button-sm"
              onClick={applyFitToContainer}
              disabled={!rasterUrl}
            >
              Reset Viewport
            </button>
          </div>

          <button
            type="button"
            className="button button-primary button-sm"
            onClick={() => svg && triggerSvgDownload(svg, rasterFilename)}
            disabled={!svg || isLoading}
          >
            Download SVG
          </button>
        </div>
      </div>

      {svg && !mapping.compatible && mapping.kind === "incompatible" && (
        <div className="error-box" role="alert" style={{ marginBottom: 12, marginTop: 0 }}>
          <strong>Overlay alignment blocked:</strong> {mapping.reason}
        </div>
      )}

      <div
        ref={containerRef}
        data-testid="overlay-viewport-canvas"
        className={`overlay-viewport ${isDragging ? "overlay-viewport-dragging" : ""}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
      >
        {!rasterUrl ? (
          <div className="preview-placeholder">
            Select a PNG or JPEG floor plan to inspect the shared raster and SVG overlay.
          </div>
        ) : rasterFailed ? (
          <div className="error-box">
            Unable to render raster image preview in browser.
          </div>
        ) : (
          <div
            ref={stageRef}
            data-testid="shared-overlay-stage"
            className="shared-stage"
            style={{
              width: refWidth > 0 ? `${refWidth}px` : undefined,
              height: refHeight > 0 ? `${refHeight}px` : undefined,
              transform: `translate3d(${viewport.offsetX}px, ${viewport.offsetY}px, 0) scale(${viewport.scale})`,
              transformOrigin: "0 0",
            }}
          >
            <img
              src={rasterUrl}
              alt={`Original raster preview of ${rasterFilename ?? "floor plan"}`}
              width={refWidth > 0 ? refWidth : undefined}
              height={refHeight > 0 ? refHeight : undefined}
              draggable={false}
              className="stage-layer-raster"
              onLoad={(e) => {
                const target = e.currentTarget;
                if (target.naturalWidth > 0 && target.naturalHeight > 0) {
                  onRasterNaturalSize?.(target.naturalWidth, target.naturalHeight);
                }
              }}
              onError={() => setRasterFailed(true)}
            />

            {canRenderSvgLayer && mapping.viewBox && (
              <img
                src={svgUrl ?? undefined}
                alt="Generated SVG vector floor plan preview"
                width={mapping.viewBox.width}
                height={mapping.viewBox.height}
                draggable={false}
                className="stage-layer-svg"
                style={{
                  width: `${mapping.viewBox.width}px`,
                  height: `${mapping.viewBox.height}px`,
                  opacity: vectorOpacity / 100,
                  transform: mapping.svgToRasterCssTransform,
                  transformOrigin: "0 0",
                }}
                onError={() => setSvgFailed(true)}
              />
            )}
          </div>
        )}

        {isLoading && (
          <div className="overlay-loading-pill" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>Generating SVG overlay...</span>
          </div>
        )}
      </div>
    </section>
  );
}
