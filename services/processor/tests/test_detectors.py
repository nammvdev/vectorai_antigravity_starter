import cv2
import numpy as np

from app.contour_detector import detect_contours, is_simple_polygon
from app.line_detector import detect_lines


def test_line_detector_merges_thick_stroke_into_single_line() -> None:
    fg = np.zeros((200, 300), dtype=np.uint8)
    cv2.line(fg, (40, 100), (260, 100), 255, thickness=3)

    lines = detect_lines(fg)
    assert len(lines) == 1
    line = lines[0]
    horiz_diff = min(line.angle_deg, 180.0 - line.angle_deg)
    assert horiz_diff < 1.5
    assert 215.0 <= line.length_px <= 225.0
    assert line.support_ratio >= 0.9


def test_line_detector_keeps_parallel_and_intersecting_lines_distinct() -> None:
    fg = np.zeros((240, 320), dtype=np.uint8)
    cv2.line(fg, (40, 60), (280, 60), 255, thickness=2)
    cv2.line(fg, (40, 120), (280, 120), 255, thickness=2)
    cv2.line(fg, (40, 180), (280, 180), 255, thickness=2)

    parallel = detect_lines(fg)
    assert len(parallel) == 3

    crossing_fg = np.zeros((240, 240), dtype=np.uint8)
    cv2.line(crossing_fg, (40, 40), (200, 200), 255, thickness=2)
    cv2.line(crossing_fg, (40, 200), (200, 40), 255, thickness=2)

    crossing = detect_lines(crossing_fg)
    assert len(crossing) == 2


def test_contour_detector_finds_rectangle_and_rejects_crossing_lines() -> None:
    rect_fg = np.zeros((240, 320), dtype=np.uint8)
    cv2.rectangle(rect_fg, (60, 50), (260, 170), 255, thickness=2)

    contours = detect_contours(rect_fg)
    assert len(contours) == 1
    assert contours[0].is_rectangle is True
    assert contours[0].has_interior_void is True
    assert len(contours[0].vertices) == 4

    # Crossing lines must NOT be misclassified as a closed polygon.
    cross_fg = np.zeros((240, 240), dtype=np.uint8)
    cv2.line(cross_fg, (40, 40), (200, 200), 255, thickness=2)
    cv2.line(cross_fg, (40, 200), (200, 40), 255, thickness=2)
    assert detect_contours(cross_fg) == []


def test_contour_detector_handles_near_closed_rectangle_and_rejects_self_intersection() -> None:
    # Near-closed rectangle with a 2px gap on one side (within 3x3 closure kernel tolerance).
    near_closed = np.zeros((200, 260), dtype=np.uint8)
    cv2.line(near_closed, (50, 40), (210, 40), 255, thickness=2)
    cv2.line(near_closed, (210, 40), (210, 150), 255, thickness=2)
    cv2.line(near_closed, (210, 150), (50, 150), 255, thickness=2)
    cv2.line(near_closed, (50, 150), (50, 97), 255, thickness=2)
    cv2.line(near_closed, (50, 95), (50, 40), 255, thickness=2)

    contours = detect_contours(near_closed)
    assert len(contours) == 1
    assert contours[0].is_rectangle is True

    # Bowtie self-intersecting vertices must fail simple-polygon check.
    bowtie = [(0.0, 0.0), (100.0, 100.0), (100.0, 0.0), (0.0, 100.0)]
    assert is_simple_polygon(bowtie) is False


def test_detectors_emit_continuous_pixel_center_coordinates() -> None:
    # Exact 1-pixel horizontal line at row y=80, cols x=40..280 -> pixel centers (40.5, 80.5)..(280.5, 80.5)
    fg = np.zeros((200, 320), dtype=np.uint8)
    fg[80, 40:281] = 255
    lines = detect_lines(fg)
    assert len(lines) == 1
    assert lines[0].start[1] == 80.5
    assert lines[0].end[1] == 80.5
    assert 40.0 <= lines[0].start[0] <= 41.0
    assert 280.0 <= lines[0].end[0] <= 281.0
    assert lines[0].support_ratio == 1.0

    # Filled 20x16 block covering pixels x=10..29, y=12..27 -> pixel centers 10.5..29.5, 12.5..27.5
    rect_fg = np.zeros((60, 80), dtype=np.uint8)
    rect_fg[12:28, 10:30] = 255
    contours = detect_contours(rect_fg)
    assert len(contours) == 1
    xs = [pt[0] for pt in contours[0].vertices]
    ys = [pt[1] for pt in contours[0].vertices]
    assert min(xs) == 10.5
    assert max(xs) == 29.5
    assert min(ys) == 12.5
    assert max(ys) == 27.5
