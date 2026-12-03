from dataclasses import dataclass
import math

import cv2
import numpy as np

from app.detection_config import ContourDetectionConfig

Point2D = tuple[float, float]


@dataclass(frozen=True)
class DetectedContour:
    """A validated closed simple polygon contour in deskewed raster coordinates."""

    vertices: list[Point2D]
    area_px2: float
    perimeter_px: float
    is_rectangle: bool
    has_interior_void: bool
    closure_applied: bool


def _orientation(a: Point2D, b: Point2D, c: Point2D) -> float:
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def _on_segment(a: Point2D, b: Point2D, p: Point2D, eps: float = 1e-6) -> bool:
    return (
        min(a[0], b[0]) - eps <= p[0] <= max(a[0], b[0]) + eps
        and min(a[1], b[1]) - eps <= p[1] <= max(a[1], b[1]) + eps
    )


def _segments_intersect(
    a1: Point2D,
    a2: Point2D,
    b1: Point2D,
    b2: Point2D,
    eps: float = 1e-6,
) -> bool:
    o1 = _orientation(a1, a2, b1)
    o2 = _orientation(a1, a2, b2)
    o3 = _orientation(b1, b2, a1)
    o4 = _orientation(b1, b2, a2)

    if ((o1 > eps and o2 < -eps) or (o1 < -eps and o2 > eps)) and (
        (o3 > eps and o4 < -eps) or (o3 < -eps and o4 > eps)
    ):
        return True

    if abs(o1) <= eps and _on_segment(a1, a2, b1, eps):
        return True
    if abs(o2) <= eps and _on_segment(a1, a2, b2, eps):
        return True
    if abs(o3) <= eps and _on_segment(b1, b2, a1, eps):
        return True
    if abs(o4) <= eps and _on_segment(b1, b2, a2, eps):
        return True
    return False


def is_simple_polygon(
    vertices: list[Point2D],
    *,
    min_edge_length: float = 1e-3,
    eps: float = 1e-6,
) -> bool:
    """Return True if closed polygon has >= 3 distinct vertices and no self-intersections."""
    n = len(vertices)
    if n < 3:
        return False

    edges = [(vertices[i], vertices[(i + 1) % n]) for i in range(n)]
    for p1, p2 in edges:
        if math.hypot(p2[0] - p1[0], p2[1] - p1[1]) < min_edge_length:
            return False

    for i in range(n):
        for j in range(i + 1, n):
            # Adjacent edges share a vertex and are expected to meet there.
            if j == i + 1 or (i == 0 and j == n - 1):
                continue
            if _segments_intersect(
                edges[i][0], edges[i][1], edges[j][0], edges[j][1], eps=eps
            ):
                return False

    return True


def _is_rectangle(vertices: list[Point2D], angle_tolerance_deg: float) -> bool:
    if len(vertices) != 4:
        return False

    for i in range(4):
        p_prev = vertices[(i - 1) % 4]
        p_curr = vertices[i]
        p_next = vertices[(i + 1) % 4]

        v1x, v1y = p_prev[0] - p_curr[0], p_prev[1] - p_curr[1]
        v2x, v2y = p_next[0] - p_curr[0], p_next[1] - p_curr[1]
        len1 = math.hypot(v1x, v1y)
        len2 = math.hypot(v2x, v2y)
        if len1 < 1e-6 or len2 < 1e-6:
            return False

        cos_angle = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (len1 * len2)))
        angle_deg = math.degrees(math.acos(cos_angle))
        if abs(angle_deg - 90.0) > angle_tolerance_deg:
            return False

    return True


def _is_stroke_inner_hole(
    parent_contour: np.ndarray,
    child_contour: np.ndarray,
    max_margin_px: float,
) -> bool:
    """Detect whether a child hole contour is just the inner edge of a hollow stroke."""
    px, py, pw, ph = cv2.boundingRect(parent_contour)
    cx, cy, cw, ch = cv2.boundingRect(child_contour)
    left_gap = cx - px
    top_gap = cy - py
    right_gap = (px + pw) - (cx + cw)
    bottom_gap = (py + ph) - (cy + ch)
    return max(left_gap, top_gap, right_gap, bottom_gap) <= max_margin_px


def detect_contours(
    binary_fg: np.ndarray,
    config: ContourDetectionConfig | None = None,
) -> list[DetectedContour]:
    """Detect closed, non-self-intersecting polygon contours in a binary foreground image."""
    cfg = config or ContourDetectionConfig()
    if binary_fg.size == 0 or int(np.count_nonzero(binary_fg)) == 0:
        return []

    pad = max(1, cfg.border_pad_px)
    padded = cv2.copyMakeBorder(
        binary_fg,
        pad,
        pad,
        pad,
        pad,
        borderType=cv2.BORDER_CONSTANT,
        value=0,
    )

    closure_applied = False
    working = padded
    if cfg.enable_controlled_closure and cfg.closure_kernel_size >= 3:
        k = cfg.closure_kernel_size if cfg.closure_kernel_size % 2 == 1 else cfg.closure_kernel_size + 1
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (k, k))
        working = cv2.morphologyEx(padded, cv2.MORPH_CLOSE, kernel)
        closure_applied = True

    contours, hierarchy = cv2.findContours(
        working,
        cv2.RETR_CCOMP,
        cv2.CHAIN_APPROX_SIMPLE,
    )
    if not contours or hierarchy is None:
        return []

    hier = hierarchy[0]
    dist_map = cv2.distanceTransform(working, cv2.DIST_L2, 3)

    # Identify inner holes that are merely the interior boundary of a stroked outer polygon.
    stroke_hole_indices: set[int] = set()
    outer_indices_with_void: set[int] = set()
    for idx in range(len(contours)):
        parent_idx = int(hier[idx][3])
        if parent_idx >= 0:
            outer_indices_with_void.add(parent_idx)
            if _is_stroke_inner_hole(
                contours[parent_idx],
                contours[idx],
                cfg.max_stroke_hole_margin_px,
            ):
                stroke_hole_indices.add(idx)

    detected: list[DetectedContour] = []
    for idx, contour in enumerate(contours):
        if idx in stroke_hole_indices:
            continue

        area = float(cv2.contourArea(contour))
        if area < cfg.min_area_px2:
            continue

        rect = cv2.minAreaRect(contour)
        short_side = min(float(rect[1][0]), float(rect[1][1]))
        if short_side < cfg.min_extent_px:
            continue

        has_void = idx in outer_indices_with_void
        if not has_void:
            # Without an interior void, ensure this is a genuine filled shape rather than
            # a thin open/crossing stroke (e.g., an 'X' or '+' whose interior is narrow ink).
            mask = np.zeros_like(working)
            cv2.drawContours(mask, [contour], -1, 255, thickness=-1)
            max_half_width = float(np.max(dist_map[mask > 0]))
            if max_half_width < cfg.min_filled_half_width_px:
                continue

        perimeter = float(cv2.arcLength(contour, closed=True))
        if perimeter <= 0.0:
            continue

        epsilon = min(
            cfg.max_approx_epsilon_px,
            max(cfg.min_approx_epsilon_px, cfg.approx_epsilon_ratio * perimeter),
        )
        approx = cv2.approxPolyDP(contour, epsilon, closed=True)
        # Offset OpenCV integer contour indices by +0.5 so vertices lie at pixel centers
        # in continuous [0, W]x[0, H] coordinates rather than top-left pixel corners.
        vertices: list[Point2D] = [
            (float(pt[0][0] - pad) + 0.5, float(pt[0][1] - pad) + 0.5) for pt in approx
        ]

        if not is_simple_polygon(vertices):
            continue

        detected.append(
            DetectedContour(
                vertices=vertices,
                area_px2=area,
                perimeter_px=perimeter,
                is_rectangle=_is_rectangle(vertices, cfg.rectangle_angle_tolerance_deg),
                has_interior_void=has_void,
                closure_applied=closure_applied,
            )
        )

    return detected
