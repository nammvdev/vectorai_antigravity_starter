from dataclasses import dataclass
import math
from typing import Literal

import cv2
import numpy as np

DenoiseMethod = Literal["none", "median", "gaussian"]
ThresholdMethod = Literal["otsu", "adaptive_gaussian"]
Point2D = tuple[float, float]


@dataclass(frozen=True)
class PreprocessingConfig:
    """Deterministic OpenCV preprocessing options for B&W technical drawings."""

    denoise_method: DenoiseMethod = "median"
    denoise_kernel_size: int = 3
    threshold_method: ThresholdMethod = "otsu"
    adaptive_block_size: int = 31
    adaptive_c: int = 10
    enable_deskew: bool = True
    expand_canvas_on_deskew: bool = True
    deskew_max_angle_deg: float = 15.0
    deskew_min_angle_deg: float = 0.25


@dataclass(frozen=True)
class DeskewTransform:
    """Bidirectional affine mapping between original raster and deskewed raster spaces.

    Both coordinate spaces use raster pixel convention (top-left origin, +X right, +Y down).
    - `forward_affine_matrix` (2x3): maps `(x_orig, y_orig)` -> `(x_deskew, y_deskew)`.
    - `inverse_affine_matrix` (2x3): maps `(x_deskew, y_deskew)` -> `(x_orig, y_orig)`.
    """

    applied: bool
    angle_deg: float
    canvas_expanded: bool
    original_width_px: int
    original_height_px: int
    processed_width_px: int
    processed_height_px: int
    forward_affine_matrix: list[list[float]]
    inverse_affine_matrix: list[list[float]]


@dataclass(frozen=True)
class PreprocessingResult:
    """Intermediate images and metadata from deterministic preprocessing."""

    grayscale: np.ndarray
    denoised: np.ndarray
    binary_fg: np.ndarray
    deskewed_binary_fg: np.ndarray
    deskew_transform: DeskewTransform
    light_background_detected: bool
    steps_applied: list[str]


def _identity_affine_matrix() -> list[list[float]]:
    return [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0]]


def apply_affine_to_point(
    matrix: list[list[float]],
    point: Point2D,
) -> Point2D:
    """Apply a 2x3 row-major affine matrix to a 2D point `(x, y)`."""
    x, y = point
    a, b, tx = matrix[0]
    c, d, ty = matrix[1]
    return (a * x + b * y + tx, c * x + d * y + ty)


def deskewed_to_original_point(
    result: PreprocessingResult,
    point: Point2D,
) -> Point2D:
    """Map a point `(x, y)` from `deskewed_binary_fg` back to original raster coordinates."""
    return apply_affine_to_point(result.deskew_transform.inverse_affine_matrix, point)


def original_to_deskewed_point(
    result: PreprocessingResult,
    point: Point2D,
) -> Point2D:
    """Map a point `(x, y)` from the original raster image into `deskewed_binary_fg`."""
    return apply_affine_to_point(result.deskew_transform.forward_affine_matrix, point)


def _ensure_odd_kernel(size: int, minimum: int = 3) -> int:
    clamped = max(minimum, int(size))
    return clamped if clamped % 2 == 1 else clamped + 1


def estimate_skew_angle_deg(
    binary_fg: np.ndarray,
    *,
    max_angle_deg: float = 15.0,
) -> float:
    """Estimate small scan skew angle (in degrees) from near-horizontal/near-vertical lines.

    Positive return value indicates clockwise tilt in image coordinates (+X right, +Y down).
    Returns 0.0 when insufficient near-axis evidence exists so intentional diagonal
    drawings are not rotated.
    """
    height, width = binary_fg.shape[:2]
    min_line_len = max(20.0, 0.08 * min(width, height))
    lines = cv2.HoughLinesP(
        binary_fg,
        rho=1.0,
        theta=math.pi / 180.0 / 4.0,  # 0.25-degree angular resolution
        threshold=max(20, int(min_line_len * 0.6)),
        minLineLength=min_line_len,
        maxLineGap=5.0,
    )
    if lines is None or len(lines) == 0:
        return 0.0

    weighted_angles: list[tuple[float, float]] = []
    for line in lines[:, 0, :]:
        x1, y1, x2, y2 = float(line[0]), float(line[1]), float(line[2]), float(line[3])
        dx = x2 - x1
        dy = y2 - y1
        length = math.hypot(dx, dy)
        if length < min_line_len:
            continue

        # Map segment angle to [-90, 90) in image coordinates (+X right, +Y down).
        angle = math.degrees(math.atan2(dy, dx))
        if angle >= 90.0:
            angle -= 180.0
        elif angle < -90.0:
            angle += 180.0

        # Distance from nearest horizontal (0°) or vertical (±90°) axis.
        if abs(angle) <= max_angle_deg:
            axis_offset = angle
        elif abs(abs(angle) - 90.0) <= max_angle_deg:
            axis_offset = angle - 90.0 if angle > 0 else angle + 90.0
        else:
            continue

        weighted_angles.append((axis_offset, length))

    if not weighted_angles:
        return 0.0

    total_weight = sum(w for _, w in weighted_angles)
    if total_weight <= 0.0:
        return 0.0

    # Weighted median is robust against occasional outlier diagonals near the cutoff.
    weighted_angles.sort(key=lambda item: item[0])
    cumulative = 0.0
    half = total_weight / 2.0
    for angle_val, weight in weighted_angles:
        cumulative += weight
        if cumulative >= half:
            return round(angle_val, 4)
    return round(weighted_angles[-1][0], 4)


def preprocess_image(
    image_bgr: np.ndarray,
    config: PreprocessingConfig | None = None,
) -> PreprocessingResult:
    """Run grayscale -> denoise -> threshold -> basic deskew on a BGR technical drawing."""
    cfg = config or PreprocessingConfig()
    steps: list[str] = []

    grayscale = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    steps.append("grayscale")

    if cfg.denoise_method == "median":
        k = _ensure_odd_kernel(cfg.denoise_kernel_size)
        denoised = cv2.medianBlur(grayscale, k)
        steps.append(f"denoise_median_{k}")
    elif cfg.denoise_method == "gaussian":
        k = _ensure_odd_kernel(cfg.denoise_kernel_size)
        denoised = cv2.GaussianBlur(grayscale, (k, k), 0.0)
        steps.append(f"denoise_gaussian_{k}")
    else:
        denoised = grayscale.copy()
        steps.append("denoise_none")

    # Standard technical drawings have dark strokes on light paper (median background >= 127).
    light_background_detected = float(np.median(denoised)) >= 127.0
    if cfg.threshold_method == "adaptive_gaussian":
        block_size = _ensure_odd_kernel(cfg.adaptive_block_size, minimum=3)
        thresh_flag = (
            cv2.THRESH_BINARY_INV if light_background_detected else cv2.THRESH_BINARY
        )
        binary_fg = cv2.adaptiveThreshold(
            denoised,
            255,
            cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
            thresh_flag,
            block_size,
            cfg.adaptive_c,
        )
        steps.append(f"threshold_adaptive_gaussian_{block_size}")
    else:
        thresh_flag = (
            (cv2.THRESH_BINARY_INV | cv2.THRESH_OTSU)
            if light_background_detected
            else (cv2.THRESH_BINARY | cv2.THRESH_OTSU)
        )
        _, binary_fg = cv2.threshold(denoised, 0, 255, thresh_flag)
        steps.append("threshold_otsu")

    height, width = binary_fg.shape[:2]
    deskew_angle = 0.0
    deskewed_binary_fg = binary_fg
    deskew_transform = DeskewTransform(
        applied=False,
        angle_deg=0.0,
        canvas_expanded=False,
        original_width_px=width,
        original_height_px=height,
        processed_width_px=width,
        processed_height_px=height,
        forward_affine_matrix=_identity_affine_matrix(),
        inverse_affine_matrix=_identity_affine_matrix(),
    )

    if cfg.enable_deskew:
        estimated = estimate_skew_angle_deg(
            binary_fg,
            max_angle_deg=cfg.deskew_max_angle_deg,
        )
        deskew_angle = estimated
        if abs(estimated) >= cfg.deskew_min_angle_deg:
            center = (width / 2.0, height / 2.0)
            # Positive `estimated` in image coordinates (+Y down) indicates clockwise tilt;
            # OpenCV's getRotationMatrix2D rotates counterclockwise in screen coordinates for +angle.
            rot = cv2.getRotationMatrix2D(center, estimated, 1.0)
            if cfg.expand_canvas_on_deskew:
                cos_a = abs(float(rot[0, 0]))
                sin_a = abs(float(rot[0, 1]))
                out_width = int(math.ceil(width * cos_a + height * sin_a))
                out_height = int(math.ceil(width * sin_a + height * cos_a))
                rot[0, 2] += (out_width - width) / 2.0
                rot[1, 2] += (out_height - height) / 2.0
                canvas_expanded = out_width != width or out_height != height
            else:
                out_width, out_height = width, height
                canvas_expanded = False

            inv_rot = cv2.invertAffineTransform(rot)
            deskewed_binary_fg = cv2.warpAffine(
                binary_fg,
                rot,
                (out_width, out_height),
                flags=cv2.INTER_NEAREST,
                borderMode=cv2.BORDER_CONSTANT,
                borderValue=0,
            )
            deskew_transform = DeskewTransform(
                applied=True,
                angle_deg=deskew_angle,
                canvas_expanded=canvas_expanded,
                original_width_px=width,
                original_height_px=height,
                processed_width_px=out_width,
                processed_height_px=out_height,
                forward_affine_matrix=[[float(v) for v in row] for row in rot],
                inverse_affine_matrix=[[float(v) for v in row] for row in inv_rot],
            )
            steps.append(f"deskew_{estimated:.2f}deg")
        else:
            deskew_transform = DeskewTransform(
                applied=False,
                angle_deg=deskew_angle,
                canvas_expanded=False,
                original_width_px=width,
                original_height_px=height,
                processed_width_px=width,
                processed_height_px=height,
                forward_affine_matrix=_identity_affine_matrix(),
                inverse_affine_matrix=_identity_affine_matrix(),
            )
            steps.append("deskew_skipped_within_tolerance")

    return PreprocessingResult(
        grayscale=grayscale,
        denoised=denoised,
        binary_fg=binary_fg,
        deskewed_binary_fg=deskewed_binary_fg,
        deskew_transform=deskew_transform,
        light_background_detected=light_background_detected,
        steps_applied=steps,
    )
