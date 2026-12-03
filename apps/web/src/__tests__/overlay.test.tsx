import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ProcessSuccessResponse } from "@vectorai/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { OverlayViewport } from "@/components/OverlayViewport";
import { Workbench } from "@/components/Workbench";
import {
  computeFitViewport,
  computeOverlayMapping,
  zoomViewportAtPoint,
} from "@/lib/overlayMapping";

function makeSampleResponse(
  overrides: Partial<ProcessSuccessResponse["data"]["summary"]> = {},
  rasterToDocumentMatrix: [[number, number, number], [number, number, number]] = [
    [1, 0, 0],
    [0, -1, 480],
  ]
): ProcessSuccessResponse {
  return {
    success: true,
    data: {
      ir_document: {
        schema_version: "1.0",
        document: {
          id: "doc_overlay_test",
          units: "px",
          coordinate_system: "cartesian_y_up",
          bounds: { min_x: 0, min_y: 0, max_x: 640, max_y: 480 },
          raster_dimensions: { width_px: 640, height_px: 480 },
          transforms: {
            raster_to_document: {
              model: "affine",
              matrix: rasterToDocumentMatrix,
              residual_error: null,
            },
            document_to_physical_mm: null,
          },
          calibration: {
            status: "uncalibrated",
            mode: "none",
            confirmed_by_user: false,
          },
        },
        entities: [],
      },
      svg: '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="640px" height="480px" viewBox="0 -480 640 480"><metadata/></svg>\n',
      summary: {
        width_px: 640,
        height_px: 480,
        entity_count: 0,
        validation_passed: true,
        schema_version: "1.0",
        document_id: "doc_overlay_test",
        detected_format: "png",
        units: "px",
        deskew_applied: false,
        deskew_angle_deg: 0,
        svg_viewbox: "0 -480 640 480",
        ...overrides,
      },
    },
  };
}

describe("MVP 2.2B Shared Raster/Vector Overlay Viewport", () => {
  let urlCounter = 0;
  let createdUrls: string[] = [];
  let revokedUrls: string[] = [];
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    urlCounter = 0;
    createdUrls = [];
    revokedUrls = [];
    URL.createObjectURL = vi.fn(() => {
      urlCounter += 1;
      const url = `blob:http://localhost:3000/overlay-${urlCounter}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });
  });

  afterEach(() => {
    cleanup();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  async function renderProcessedWorkbench(sample: ProcessSuccessResponse) {
    globalThis.fetch = vi.fn(async () => {
      return new Response(JSON.stringify(sample), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const rendered = render(<Workbench />);
    const fileInput = screen.getByLabelText("Select floor plan image");
    const pngFile = new File(
      [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
      "floor.png",
      { type: "image/png" }
    );
    fireEvent.change(fileInput, { target: { files: [pngFile] } });
    fireEvent.click(screen.getByRole("button", { name: "Process Floor Plan" }));
    await waitFor(() => {
      expect(screen.getByTestId("workbench-status").textContent).toBe("Success");
    });
    return rendered;
  }

  it("1 & 2. shares the same zoom and pan transform across raster and vector layers", async () => {
    await renderProcessedWorkbench(makeSampleResponse());

    fireEvent.click(screen.getByRole("button", { name: "Overlay" }));

    const stage = screen.getByTestId("shared-overlay-stage");
    const rasterImg = screen.getByAltText("Original raster preview of floor.png");
    const svgImg = screen.getByAltText("Generated SVG vector floor plan preview");
    expect(stage.contains(rasterImg)).toBe(true);
    expect(stage.contains(svgImg)).toBe(true);

    // Zoom in updates shared stage scale
    fireEvent.click(screen.getByRole("button", { name: "Zoom in overlay" }));
    expect(stage.style.transform).toContain("scale(1.25)");
    expect(screen.getByTestId("overlay-zoom-label").textContent).toBe("125%");

    // Pointer drag pans shared stage (both layers move together)
    const canvas = screen.getByTestId("overlay-viewport-canvas");
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 145, clientY: 130 });
    expect(stage.style.transform).toContain("translate3d(45px, 30px, 0) scale(1.25)");
    fireEvent.pointerUp(canvas, { pointerId: 1, clientX: 145, clientY: 130 });
    expect(stage.style.transform).toContain("translate3d(45px, 30px, 0) scale(1.25)");
  });

  it("3 & 4. vector opacity slider affects only SVG layer and visibility toggle keeps raster visible", async () => {
    await renderProcessedWorkbench(makeSampleResponse());
    fireEvent.click(screen.getByRole("button", { name: "Overlay" }));

    const rasterImg = screen.getByAltText(
      "Original raster preview of floor.png"
    ) as HTMLImageElement;
    const svgImg = screen.getByAltText(
      "Generated SVG vector floor plan preview"
    ) as HTMLImageElement;

    // Default opacity is 50% on vector only
    expect(svgImg.style.opacity).toBe("0.5");
    expect(rasterImg.style.opacity).toBe("");

    const slider = screen.getByLabelText("Vector overlay opacity") as HTMLInputElement;
    fireEvent.change(slider, { target: { value: "85" } });
    expect(svgImg.style.opacity).toBe("0.85");
    expect(rasterImg.style.opacity).toBe("");

    // Toggle vector visibility off -> SVG disappears, raster stays visible
    const toggleBtn = screen.getByRole("button", { name: "Vector: Visible" });
    fireEvent.click(toggleBtn);
    expect(screen.queryByAltText("Generated SVG vector floor plan preview")).toBeNull();
    expect(screen.getByAltText("Original raster preview of floor.png")).toBeTruthy();

    // Toggle back on
    fireEvent.click(screen.getByRole("button", { name: "Vector: Hidden" }));
    expect(screen.getByAltText("Generated SVG vector floor plan preview")).toBeTruthy();
  });

  it("5. fit-to-view preserves aspect ratio and cursor zoom anchors point", () => {
    const fit = computeFitViewport({
      viewportWidth: 832,
      viewportHeight: 432,
      contentWidth: 1600,
      contentHeight: 800,
      paddingPx: 16,
    });
    // avail = 800 x 400 -> exact 0.5 uniform scale, centered (offsetX=16, offsetY=16)
    expect(fit.scale).toBe(0.5);
    expect(fit.offsetX).toBe(16);
    expect(fit.offsetY).toBe(16);
    expect(fit.isFit).toBe(true);

    // Cursor zoom keeps world point under (anchorX, anchorY) fixed
    const zoomed = zoomViewportAtPoint(fit, {
      factor: 2,
      anchorX: 216,
      anchorY: 116,
    });
    const worldBeforeX = (216 - fit.offsetX) / fit.scale;
    const worldBeforeY = (116 - fit.offsetY) / fit.scale;
    const worldAfterX = (216 - zoomed.offsetX) / zoomed.scale;
    const worldAfterY = (116 - zoomed.offsetY) / zoomed.scale;
    expect(worldAfterX).toBeCloseTo(worldBeforeX, 6);
    expect(worldAfterY).toBeCloseTo(worldBeforeY, 6);
  });

  it("6 & 7. handles non-zero and negative SVG viewBox origins mathematically", () => {
    // Non-zero positive origin matching raster_to_document translation (100, 50)
    const shifted = computeOverlayMapping({
      rasterWidth: 640,
      rasterHeight: 480,
      svgViewBox: "100 -530 640 480",
      rasterToDocument: {
        model: "affine",
        matrix: [
          [1, 0, 100],
          [0, -1, 530],
        ],
      },
    });
    expect(shifted.compatible).toBe(true);
    expect(shifted.kind).toBe("direct_identity");

    // Negative scaled CAD origin with 2x scale in raster_to_document
    const negScaled = computeOverlayMapping({
      rasterWidth: 640,
      rasterHeight: 480,
      svgViewBox: "-500 -1200 1280 960",
      rasterToDocument: {
        model: "affine",
        matrix: [
          [2, 0, -500],
          [0, -2, 1200],
        ],
      },
    });
    expect(negScaled.compatible).toBe(true);
    expect(negScaled.kind).toBe("transformed");
    expect(negScaled.svgToRasterCssTransform).toBe("matrix(0.5, 0, 0, 0.5, 0, 0)");

    // Non-zero viewBox origin with unshifted raster_to_document exposes explicit offset (no silent snap)
    const offsetOrigin = computeOverlayMapping({
      rasterWidth: 640,
      rasterHeight: 480,
      svgViewBox: "-100 -580 640 480",
      rasterToDocument: {
        model: "affine",
        matrix: [
          [1, 0, 0],
          [0, -1, 480],
        ],
      },
    });
    expect(offsetOrigin.compatible).toBe(true);
    expect(offsetOrigin.kind).toBe("transformed");
    expect(offsetOrigin.svgToRasterCssTransform).toBe("matrix(1, 0, 0, 1, -100, -100)");
  });

  it("8. detects and reports invalid or incompatible viewBox without stretching SVG", () => {
    const invalid = computeOverlayMapping({
      rasterWidth: 640,
      rasterHeight: 480,
      svgViewBox: "0 0 0 480",
      rasterToDocument: null,
    });
    expect(invalid.compatible).toBe(false);
    expect(invalid.kind).toBe("incompatible");

    const mismatched = computeOverlayMapping({
      rasterWidth: 640,
      rasterHeight: 480,
      svgViewBox: "0 -900 1600 900",
      rasterToDocument: null,
    });
    expect(mismatched.compatible).toBe(false);
    expect(mismatched.kind).toBe("incompatible");

    render(
      <OverlayViewport
        rasterUrl="blob:raster"
        rasterFilename="floor.png"
        svg="<svg/>"
        svgUrl="blob:svg"
        isLoading={false}
        mapping={mismatched}
        viewport={{ scale: 1, offsetX: 0, offsetY: 0, isFit: true }}
        onViewportChange={vi.fn()}
        vectorVisible={true}
        onToggleVectorVisible={vi.fn()}
        vectorOpacity={50}
        onVectorOpacityChange={vi.fn()}
      />
    );
    expect(screen.getByRole("alert").textContent).toContain("Overlay alignment blocked");
    expect(screen.queryByAltText("Generated SVG vector floor plan preview")).toBeNull();
  });

  it("9 & 10. preserves viewport zoom across mode switches and cleans up Blob URLs only on replace/unmount", async () => {
    const { unmount } = await renderProcessedWorkbench(makeSampleResponse());
    const initialCreatedCount = createdUrls.length;
    expect(initialCreatedCount).toBe(2); // 1 raster + 1 svg
    expect(revokedUrls.length).toBe(0);

    // Zoom in inside Side by Side mode
    fireEvent.click(screen.getByRole("button", { name: "Zoom in raster" }));

    // Switch to Overlay -> zoom state preserved and no Blob URLs recreated/revoked
    fireEvent.click(screen.getByRole("button", { name: "Overlay" }));
    expect(screen.getByTestId("overlay-zoom-label").textContent).toBe("125%");
    expect(createdUrls.length).toBe(initialCreatedCount);
    expect(revokedUrls.length).toBe(0);

    // Switch to Vector SVG and Original Raster -> Blob URLs still reused cleanly
    fireEvent.click(screen.getByRole("button", { name: "Vector SVG" }));
    fireEvent.click(screen.getByRole("button", { name: "Original Raster" }));
    expect(createdUrls.length).toBe(initialCreatedCount);
    expect(revokedUrls.length).toBe(0);

    // Unmount revokes all created Blob URLs
    unmount();
    expect(revokedUrls).toEqual(createdUrls);
  });
});
