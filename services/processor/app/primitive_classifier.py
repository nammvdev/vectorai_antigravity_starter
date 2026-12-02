from dataclasses import dataclass
import math

from app.contour_detector import DetectedContour
from app.detection_config import ClassifierConfig
from app.line_detector import DetectedLine

Point2D = tuple[float, float]


@dataclass(frozen=True)
class ClassifiedLine:
    start: Point2D
    end: Point2D
    length_px: float
    support_ratio: float
    merged_segment_count: int


@dataclass(frozen=True)
class ClassifiedPolyline:
    points: list[Point2D]
    closed: bool


@dataclass(frozen=True)
class ClassifiedPolygon:
    outer_ring: list[Point2D]
    area_px2: float
    is_rectangle: bool
    closure_applied: bool


@dataclass(frozen=True)
class ClassifiedPrimitives:
    lines: list[ClassifiedLine]
    polylines: list[ClassifiedPolyline]
    polygons: list[ClassifiedPolygon]
    suppressed_polygon_edge_lines: int


def _undirected_angle_deg(p1: Point2D, p2: Point2D) -> float:
    angle = math.degrees(math.atan2(p2[1] - p1[1], p2[0] - p1[0])) % 180.0
    if angle >= 180.0:
        angle -= 180.0
    return angle


def _angle_diff_deg(a: float, b: float) -> float:
    diff = abs(a - b) % 180.0
    return min(diff, 180.0 - diff)


def _point_to_segment_distance(pt: Point2D, seg_a: Point2D, seg_b: Point2D) -> float:
    vx = seg_b[0] - seg_a[0]
    vy = seg_b[1] - seg_a[1]
    len_sq = vx * vx + vy * vy
    if len_sq <= 1e-12:
        return math.hypot(pt[0] - seg_a[0], pt[1] - seg_a[1])
    t = max(0.0, min(1.0, ((pt[0] - seg_a[0]) * vx + (pt[1] - seg_a[1]) * vy) / len_sq))
    proj_x = seg_a[0] + t * vx
    proj_y = seg_a[1] + t * vy
    return math.hypot(pt[0] - proj_x, pt[1] - proj_y)


def _line_matches_polygon_edge(
    line: DetectedLine,
    polygon: ClassifiedPolygon,
    cfg: ClassifierConfig,
) -> bool:
    """Return True if a detected line is a duplicate of an edge of `polygon`."""
    ring = polygon.outer_ring
    n = len(ring)
    line_len = max(1e-6, line.length_px)

    for i in range(n):
        edge_a = ring[i]
        edge_b = ring[(i + 1) % n]
        edge_dx = edge_b[0] - edge_a[0]
        edge_dy = edge_b[1] - edge_a[1]
        edge_len = math.hypot(edge_dx, edge_dy)
        if edge_len < 1e-6:
            continue

        edge_angle = _undirected_angle_deg(edge_a, edge_b)
        if _angle_diff_deg(line.angle_deg, edge_angle) > cfg.polygon_edge_angle_tolerance_deg:
            continue

        mid = (0.5 * (line.start[0] + line.end[0]), 0.5 * (line.start[1] + line.end[1]))
        d_start = _point_to_segment_distance(line.start, edge_a, edge_b)
        d_end = _point_to_segment_distance(line.end, edge_a, edge_b)
        d_mid = _point_to_segment_distance(mid, edge_a, edge_b)
        if max(d_start, d_end, d_mid) > cfg.polygon_edge_distance_px:
            continue

        # Measure 1D projected overlap along the edge direction.
        ux, uy = edge_dx / edge_len, edge_dy / edge_len
        t_s = (line.start[0] - edge_a[0]) * ux + (line.start[1] - edge_a[1]) * uy
        t_e = (line.end[0] - edge_a[0]) * ux + (line.end[1] - edge_a[1]) * uy
        l_min, l_max = min(t_s, t_e), max(t_s, t_e)
        overlap = max(0.0, min(edge_len, l_max) - max(0.0, l_min))
        if overlap / line_len >= cfg.polygon_edge_overlap_ratio:
            return True

    return False


def classify_primitives(
    lines: list[DetectedLine],
    contours: list[DetectedContour],
    config: ClassifierConfig | None = None,
    *,
    polylines: list[ClassifiedPolyline] | None = None,
) -> ClassifiedPrimitives:
    """Classify detected contours/lines into non-duplicate IR primitive candidates."""
    cfg = config or ClassifierConfig()

    classified_polygons: list[ClassifiedPolygon] = [
        ClassifiedPolygon(
            outer_ring=list(contour.vertices),
            area_px2=contour.area_px2,
            is_rectangle=contour.is_rectangle,
            closure_applied=contour.closure_applied,
        )
        for contour in contours
    ]

    classified_lines: list[ClassifiedLine] = []
    suppressed = 0
    for line in lines:
        if any(_line_matches_polygon_edge(line, poly, cfg) for poly in classified_polygons):
            suppressed += 1
            continue
        classified_lines.append(
            ClassifiedLine(
                start=line.start,
                end=line.end,
                length_px=line.length_px,
                support_ratio=line.support_ratio,
                merged_segment_count=line.merged_segment_count,
            )
        )

    return ClassifiedPrimitives(
        lines=classified_lines,
        polylines=list(polylines) if polylines else [],
        polygons=classified_polygons,
        suppressed_polygon_edge_lines=suppressed,
    )
