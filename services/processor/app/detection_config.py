from dataclasses import dataclass, field


@dataclass(frozen=True)
class LineDetectionConfig:
    """Configuration for deterministic Hough line detection and deduplication."""

    hough_rho_px: float = 1.0
    hough_theta_deg: float = 0.5
    hough_threshold: int = 20
    min_line_length_px: float = 18.0
    max_line_gap_px: float = 5.0
    # Deduplication / collinear merging thresholds
    merge_angle_tolerance_deg: float = 3.0
    merge_perp_distance_px: float = 4.5
    merge_gap_px: float = 12.0


@dataclass(frozen=True)
class ContourDetectionConfig:
    """Configuration for closed contour extraction and simple polygon checks."""

    border_pad_px: int = 4
    enable_controlled_closure: bool = True
    closure_kernel_size: int = 3
    min_area_px2: float = 100.0
    min_extent_px: float = 10.0
    min_filled_half_width_px: float = 4.5
    max_stroke_hole_margin_px: float = 10.0
    approx_epsilon_ratio: float = 0.02
    min_approx_epsilon_px: float = 2.0
    max_approx_epsilon_px: float = 8.0
    rectangle_angle_tolerance_deg: float = 10.0


@dataclass(frozen=True)
class ClassifierConfig:
    """Configuration for classifying lines/contours into IR primitives without duplicates."""

    polygon_edge_angle_tolerance_deg: float = 6.0
    polygon_edge_distance_px: float = 5.0
    polygon_edge_overlap_ratio: float = 0.7
    polyline_connect_distance_px: float = 4.0
    polyline_min_segments: int = 2


@dataclass(frozen=True)
class DetectionPipelineConfig:
    """Top-level configuration for Milestone 2 raster detection and IR generation."""

    lines: LineDetectionConfig = field(default_factory=LineDetectionConfig)
    contours: ContourDetectionConfig = field(default_factory=ContourDetectionConfig)
    classifier: ClassifierConfig = field(default_factory=ClassifierConfig)
    algorithm_version: str = "1.0.0"
