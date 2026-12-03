export interface ParsedSvgViewBox {
  minX: number;
  minY: number;
  width: number;
  height: number;
  aspectRatio: number;
}

export function parseSvgViewBox(
  rawViewBox: string | null | undefined
): ParsedSvgViewBox | null {
  if (typeof rawViewBox !== "string") {
    return null;
  }
  const trimmed = rawViewBox.trim();
  if (!trimmed) {
    return null;
  }

  const tokens = trimmed.split(/\s+/);
  if (tokens.length !== 4) {
    return null;
  }

  const parsed = tokens.map((token) => Number(token));
  if (parsed.some((value) => !Number.isFinite(value))) {
    return null;
  }

  const [minX, minY, width, height] = parsed;
  if (width <= 0 || height <= 0) {
    return null;
  }

  return {
    minX,
    minY,
    width,
    height,
    aspectRatio: width / height,
  };
}
