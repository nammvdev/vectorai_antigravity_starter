import type { IRTransform2D } from "@vectorai/contracts";
import { parseSvgViewBox, type ParsedSvgViewBox } from "./svgViewBox";

export type OverlayMappingKind =
  | "direct_identity"
  | "transformed"
  | "incompatible"
  | "pending";

export interface OverlayMappingResult {
  kind: OverlayMappingKind;
  compatible: boolean;
  reason: string;
  rasterWidth: number | null;
  rasterHeight: number | null;
  viewBox: ParsedSvgViewBox | null;
  /** CSS transform applied to the SVG layer (origin 0,0) to align SVG local coords into raster pixel coords. */
  svgToRasterCssTransform: string;
  /** Human-readable mapping formula / matrix summary for diagnostics. */
  mappingSummary: string;
}

export interface ViewportState {
  scale: number;
  offsetX: number;
  offsetY: number;
  isFit: boolean;
}

export const MIN_VIEWPORT_SCALE = 0.05;
export const MAX_VIEWPORT_SCALE = 16;

const EPS = 1e-6;

function approxEqual(a: number, b: number, tol = 1e-4): boolean {
  return Math.abs(a - b) <= tol;
}

/**
 * Compute exact mathematical mapping between the SVG viewBox coordinate frame
 * and the original raster reference coordinate frame [0, W_r] x [0, H_r].
 *
 * Never fabricates arbitrary translations or silently stretches mismatched viewBoxes.
 */
export function computeOverlayMapping(params: {
  rasterWidth: number | null | undefined;
  rasterHeight: number | null | undefined;
  svgViewBox: string | null | undefined;
  rasterToDocument?: IRTransform2D | null;
}): OverlayMappingResult {
  const { rasterWidth, rasterHeight, svgViewBox, rasterToDocument } = params;

  const hasValidRaster =
    typeof rasterWidth === "number" &&
    Number.isFinite(rasterWidth) &&
    rasterWidth > 0 &&
    typeof rasterHeight === "number" &&
    Number.isFinite(rasterHeight) &&
    rasterHeight > 0;

  if (!hasValidRaster) {
    return {
      kind: "pending",
      compatible: false,
      reason: "Waiting for valid raster image dimensions.",
      rasterWidth: null,
      rasterHeight: null,
      viewBox: parseSvgViewBox(svgViewBox),
      svgToRasterCssTransform: "none",
      mappingSummary: "Pending raster dimensions",
    };
  }

  if (svgViewBox === undefined || svgViewBox === null) {
    return {
      kind: "pending",
      compatible: false,
      reason: "Process the raster image to generate SVG geometry and viewBox metadata.",
      rasterWidth,
      rasterHeight,
      viewBox: null,
      svgToRasterCssTransform: "none",
      mappingSummary: "No SVG generated yet",
    };
  }

  const parsedVb = parseSvgViewBox(svgViewBox);
  if (!parsedVb) {
    return {
      kind: "incompatible",
      compatible: false,
      reason:
        "SVG viewBox is missing or malformed (expected 4 finite numbers with positive width and height).",
      rasterWidth,
      rasterHeight,
      viewBox: null,
      svgToRasterCssTransform: "none",
      mappingSummary: "Invalid viewBox",
    };
  }

  // Case 1: Standard MVP 1 uncalibrated raster-pixel identity:
  // viewBox = "0 -H_r W_r H_r" with raster_to_document = [[1,0,0],[0,-1,H_r]] (or omitted).
  const matchesIdentityBox =
    approxEqual(parsedVb.minX, 0) &&
    approxEqual(parsedVb.minY, -rasterHeight) &&
    approxEqual(parsedVb.width, rasterWidth) &&
    approxEqual(parsedVb.height, rasterHeight);

  if (matchesIdentityBox && (!rasterToDocument || rasterToDocument.model === "affine")) {
    if (!rasterToDocument) {
      return {
        kind: "direct_identity",
        compatible: true,
        reason:
          "SVG viewBox matches original raster bounds [0, W] x [0, H] with 1:1 pixel alignment.",
        rasterWidth,
        rasterHeight,
        viewBox: parsedVb,
        svgToRasterCssTransform: "none",
        mappingSummary: "Direct 1:1 identity (1 SVG unit = 1 raster px)",
      };
    }
    const [[a, b, tx], [c, d, ty]] = rasterToDocument.matrix;
    const isIdentityAffine =
      approxEqual(a, 1) &&
      approxEqual(b, 0) &&
      approxEqual(tx, 0) &&
      approxEqual(c, 0) &&
      approxEqual(d, -1) &&
      approxEqual(ty, rasterHeight);
    if (isIdentityAffine) {
      return {
        kind: "direct_identity",
        compatible: true,
        reason:
          "SVG viewBox and IR raster_to_document form an exact 1:1 identity with original raster pixels.",
        rasterWidth,
        rasterHeight,
        viewBox: parsedVb,
        svgToRasterCssTransform: "none",
        mappingSummary: "Direct 1:1 identity (1 SVG unit = 1 raster px)",
      };
    }
  }

  // Case 2: Explicit affine raster_to_document transform present in IR v1.0.
  if (rasterToDocument?.model === "affine") {
    const [[a, b, tx], [c, d, ty]] = rasterToDocument.matrix;
    // Compose:
    //   doc = [[a, b, tx], [c, d, ty]] * [x_r, y_r, 1]^T
    //   svg_local = [x_doc - vbX, -y_doc - vbY]
    //             = [[a, b, tx - vbX], [-c, -d, -ty - vbY]] * [x_r, y_r, 1]^T
    const m00 = a;
    const m01 = b;
    const m02 = tx - parsedVb.minX;
    const m10 = -c;
    const m11 = -d;
    const m12 = -ty - parsedVb.minY;

    const det = m00 * m11 - m01 * m10;
    if (!Number.isFinite(det) || Math.abs(det) <= EPS) {
      return {
        kind: "incompatible",
        compatible: false,
        reason:
          "IR raster_to_document transform is singular and cannot be inverted to raster coordinates.",
        rasterWidth,
        rasterHeight,
        viewBox: parsedVb,
        svgToRasterCssTransform: "none",
        mappingSummary: "Singular transform (non-invertible)",
      };
    }

    // Invert M = [[m00, m01, m02], [m10, m11, m12]] to map SVG-local -> raster pixels.
    const invA = m11 / det;
    const invB = -m01 / det;
    const invC = -m10 / det;
    const invD = m00 / det;
    const invTx = -(invA * m02 + invB * m12);
    const invTy = -(invC * m02 + invD * m12);

    const isPureIdentity =
      approxEqual(invA, 1) &&
      approxEqual(invB, 0) &&
      approxEqual(invC, 0) &&
      approxEqual(invD, 1) &&
      approxEqual(invTx, 0) &&
      approxEqual(invTy, 0);

    if (isPureIdentity) {
      return {
        kind: "direct_identity",
        compatible: true,
        reason:
          "SVG viewBox and IR raster_to_document map identically to original raster coordinates.",
        rasterWidth,
        rasterHeight,
        viewBox: parsedVb,
        svgToRasterCssTransform: "none",
        mappingSummary: "Direct 1:1 identity",
      };
    }

    const cssMatrix = `matrix(${Number(invA.toFixed(8))}, ${Number(
      invC.toFixed(8)
    )}, ${Number(invB.toFixed(8))}, ${Number(invD.toFixed(8))}, ${Number(
      invTx.toFixed(6)
    )}, ${Number(invTy.toFixed(6))})`;

    return {
      kind: "transformed",
      compatible: true,
      reason:
        "Overlay aligns SVG into raster space using IR raster_to_document inverse affine transform.",
      rasterWidth,
      rasterHeight,
      viewBox: parsedVb,
      svgToRasterCssTransform: cssMatrix,
      mappingSummary: `Transformed via inverse raster_to_document (${cssMatrix})`,
    };
  }

  // Case 3: Homography or mismatched viewBox without valid affine raster_to_document mapping.
  if (rasterToDocument?.model === "homography") {
    return {
      kind: "incompatible",
      compatible: false,
      reason:
        "IR uses a projective homography transform, which requires perspective overlay warping not yet supported.",
      rasterWidth,
      rasterHeight,
      viewBox: parsedVb,
      svgToRasterCssTransform: "none",
      mappingSummary: "Unsupported projective homography",
    };
  }

  return {
    kind: "incompatible",
    compatible: false,
    reason: `SVG viewBox (${parsedVb.minX} ${parsedVb.minY} ${parsedVb.width} ${parsedVb.height}) does not match raster dimensions (${rasterWidth} × ${rasterHeight} px) and no valid raster_to_document transform was provided.`,
    rasterWidth,
    rasterHeight,
    viewBox: parsedVb,
    svgToRasterCssTransform: "none",
    mappingSummary: "Incompatible bounds (no transform available)",
  };
}

export function computeFitViewport(params: {
  viewportWidth: number;
  viewportHeight: number;
  contentWidth: number;
  contentHeight: number;
  paddingPx?: number;
}): ViewportState {
  const {
    viewportWidth,
    viewportHeight,
    contentWidth,
    contentHeight,
    paddingPx = 16,
  } = params;

  if (
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0
  ) {
    return { scale: 1, offsetX: 0, offsetY: 0, isFit: true };
  }

  const availW = Math.max(1, viewportWidth - paddingPx * 2);
  const availH = Math.max(1, viewportHeight - paddingPx * 2);
  const rawScale = Math.min(availW / contentWidth, availH / contentHeight);
  const scale = Math.min(
    MAX_VIEWPORT_SCALE,
    Math.max(MIN_VIEWPORT_SCALE, rawScale)
  );
  const offsetX = (viewportWidth - contentWidth * scale) / 2;
  const offsetY = (viewportHeight - contentHeight * scale) / 2;

  return {
    scale,
    offsetX,
    offsetY,
    isFit: true,
  };
}

export function zoomViewportAtPoint(
  current: ViewportState,
  params: {
    factor: number;
    anchorX: number;
    anchorY: number;
  }
): ViewportState {
  const { factor, anchorX, anchorY } = params;
  const nextScale = Math.min(
    MAX_VIEWPORT_SCALE,
    Math.max(MIN_VIEWPORT_SCALE, current.scale * factor)
  );
  if (Math.abs(nextScale - current.scale) < 1e-9) {
    return { ...current, isFit: false };
  }

  const worldX = (anchorX - current.offsetX) / current.scale;
  const worldY = (anchorY - current.offsetY) / current.scale;

  return {
    scale: nextScale,
    offsetX: anchorX - worldX * nextScale,
    offsetY: anchorY - worldY * nextScale,
    isFit: false,
  };
}
