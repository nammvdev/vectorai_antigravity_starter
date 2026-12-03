from dataclasses import dataclass
import math

import cv2
import numpy as np

from app.detection_config import LineDetectionConfig

Point2D = tuple[float, float]


@dataclass(frozen=True)
class DetectedLine:
    """A straight line segment detected in deskewed raster pixel coordinates."""

    start: Point2D
    end: Point2D
    length_px: float
    angle_deg: float
    support_ratio: float
    merged_segment_count: int


def _segment_angle_deg(dx: float, dy: float) -> float:
    """Return undirected orientation in [0, 180) degrees."""
    angle = math.degrees(math.atan2(dy, dx)) % 180.0
    if angle >= 180.0:
        angle -= 180.0
    return angle


def _angular_diff_deg(a1: float, a2: float) -> float:
    diff = abs(a1 - a2) % 180.0
    return min(diff, 180.0 - diff)


def _point_to_line_distance(
    pt: Point2D,
    line_origin: Point2D,
    unit_dir: Point2D,
) -> float:
    dx = pt[0] - line_origin[0]
    dy = pt[1] - line_origin[1]
    # 2D cross product magnitude with unit vector = perpendicular distance.
    return abs(dx * unit_dir[1] - dy * unit_dir[0])


def _sample_foreground_support(
    binary_fg: np.ndarray,
    start: Point2D,
    end: Point2D,
) -> float:
    """Compute fraction of points along `start -> end` backed by foreground pixels (3x3 neighborhood)."""
    height, width = binary_fg.shape[:2]
    length = math.hypot(end[0] - start[0], end[1] - start[1])
    steps = max(2, int(math.ceil(length)))
    hits = 0
    for i in range(steps):
        t = i / max(1, steps - 1)
        x = int(math.floor(start[0] + t * (end[0] - start[0])))
        y = int(math.floor(start[1] + t * (end[1] - start[1])))
        x0, x1 = max(0, x - 1), min(width, x + 2)
        y0, y1 = max(0, y - 1), min(height, y + 2)
        if x0 < x1 and y0 < y1 and np.any(binary_fg[y0:y1, x0:x1] > 0):
            hits += 1
    return round(min(1.0, hits / steps), 4)


def _merge_cluster(
    segments: list[tuple[Point2D, Point2D]],
    binary_fg: np.ndarray,
) -> DetectedLine:
    """Fit a single segment through the weighted centroid of a collinear segment cluster."""
    weights: list[float] = []
    centers_x: list[float] = []
    centers_y: list[float] = []
    sum_cos2 = 0.0
    sum_sin2 = 0.0

    for p1, p2 in segments:
        dx = p2[0] - p1[0]
        dy = p2[1] - p1[1]
        length = math.hypot(dx, dy)
        if length <= 0.0:
            continue
        theta = math.atan2(dy, dx)
        # Double-angle averaging handles 0° / 180° wrap-around cleanly.
        sum_cos2 += length * math.cos(2.0 * theta)
        sum_sin2 += length * math.sin(2.0 * theta)
        weights.append(length)
        centers_x.append(0.5 * (p1[0] + p2[0]) * length)
        centers_y.append(0.5 * (p1[1] + p2[1]) * length)

    total_w = sum(weights)
    cx = sum(centers_x) / total_w
    cy = sum(centers_y) / total_w
    principal_theta = 0.5 * math.atan2(sum_sin2, sum_cos2)
    ux = math.cos(principal_theta)
    uy = math.sin(principal_theta)

    projections: list[float] = []
    for p1, p2 in segments:
        for pt in (p1, p2):
            projections.append((pt[0] - cx) * ux + (pt[1] - cy) * uy)

    t_min = min(projections)
    t_max = max(projections)
    start = (cx + t_min * ux, cy + t_min * uy)
    end = (cx + t_max * ux, cy + t_max * uy)

    dx = end[0] - start[0]
    dy = end[1] - start[1]
    length_px = math.hypot(dx, dy)
    angle_deg = _segment_angle_deg(dx, dy)
    support = _sample_foreground_support(binary_fg, start, end)

    return DetectedLine(
        start=start,
        end=end,
        length_px=length_px,
        angle_deg=angle_deg,
        support_ratio=support,
        merged_segment_count=len(segments),
    )


def _segments_should_merge(
    seg_a: tuple[Point2D, Point2D],
    seg_b: tuple[Point2D, Point2D],
    cfg: LineDetectionConfig,
) -> bool:
    ax1, ay1 = seg_a[0]
    ax2, ay2 = seg_a[1]
    bx1, by1 = seg_b[0]
    bx2, by2 = seg_b[1]

    adx, ady = ax2 - ax1, ay2 - ay1
    bdx, bdy = bx2 - bx1, by2 - by1
    alen = math.hypot(adx, ady)
    blen = math.hypot(bdx, bdy)
    if alen == 0.0 or blen == 0.0:
        return False

    angle_a = _segment_angle_deg(adx, ady)
    angle_b = _segment_angle_deg(bdx, bdy)
    if _angular_diff_deg(angle_a, angle_b) > cfg.merge_angle_tolerance_deg:
        return False

    # Use the longer segment as reference axis for perpendicular distance & overlap.
    if alen >= blen:
        ref_origin = ((ax1 + ax2) * 0.5, (ay1 + ay2) * 0.5)
        ux, uy = adx / alen, ady / alen
        other_mid = ((bx1 + bx2) * 0.5, (by1 + by2) * 0.5)
    else:
        ref_origin = ((bx1 + bx2) * 0.5, (by1 + by2) * 0.5)
        ux, uy = bdx / blen, bdy / blen
        other_mid = ((ax1 + ax2) * 0.5, (ay1 + ay2) * 0.5)

    if _point_to_line_distance(other_mid, ref_origin, (ux, uy)) > cfg.merge_perp_distance_px:
        return False

    proj_a = [
        (ax1 - ref_origin[0]) * ux + (ay1 - ref_origin[1]) * uy,
        (ax2 - ref_origin[0]) * ux + (ay2 - ref_origin[1]) * uy,
    ]
    proj_b = [
        (bx1 - ref_origin[0]) * ux + (by1 - ref_origin[1]) * uy,
        (bx2 - ref_origin[0]) * ux + (by2 - ref_origin[1]) * uy,
    ]
    a_min, a_max = min(proj_a), max(proj_a)
    b_min, b_max = min(proj_b), max(proj_b)

    gap = max(a_min, b_min) - min(a_max, b_max)
    return gap <= cfg.merge_gap_px


def detect_lines(
    binary_fg: np.ndarray,
    config: LineDetectionConfig | None = None,
) -> list[DetectedLine]:
    """Detect and deduplicate straight line segments from a binary foreground image."""
    cfg = config or LineDetectionConfig()
    if binary_fg.size == 0 or int(np.count_nonzero(binary_fg)) == 0:
        return []

    raw = cv2.HoughLinesP(
        binary_fg,
        rho=cfg.hough_rho_px,
        theta=math.radians(cfg.hough_theta_deg),
        threshold=cfg.hough_threshold,
        minLineLength=cfg.min_line_length_px,
        maxLineGap=cfg.max_line_gap_px,
    )
    if raw is None or len(raw) == 0:
        return []

    raw_segments: list[tuple[Point2D, Point2D]] = []
    for row in raw[:, 0, :]:
        # Convert OpenCV integer pixel-index coordinates [0, W-1]x[0, H-1] to
        # continuous pixel-center coordinates [0.5, W-0.5]x[0.5, H-0.5].
        p1 = (float(row[0]) + 0.5, float(row[1]) + 0.5)
        p2 = (float(row[2]) + 0.5, float(row[3]) + 0.5)
        if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) >= cfg.min_line_length_px:
            raw_segments.append((p1, p2))

    if not raw_segments:
        return []

    # Sort longest-first so dominant strokes anchor cluster merging deterministically.
    raw_segments.sort(
        key=lambda seg: math.hypot(seg[1][0] - seg[0][0], seg[1][1] - seg[0][1]),
        reverse=True,
    )

    n = len(raw_segments)
    visited = [False] * n
    merged_lines: list[DetectedLine] = []

    for i in range(n):
        if visited[i]:
            continue
        visited[i] = True
        cluster = [raw_segments[i]]
        queue = [raw_segments[i]]

        while queue:
            current = queue.pop(0)
            for j in range(n):
                if visited[j]:
                    continue
                if _segments_should_merge(current, raw_segments[j], cfg):
                    visited[j] = True
                    cluster.append(raw_segments[j])
                    queue.append(raw_segments[j])

        candidate = _merge_cluster(cluster, binary_fg)
        if candidate.length_px >= cfg.min_line_length_px:
            merged_lines.append(candidate)

    return merged_lines
