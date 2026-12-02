export const IR_SCHEMA_VERSION = "1.0" as const;

export type IRUnit = "mm" | "cm" | "m" | "inch" | "pt" | "px" | "unknown";

export type IRCoordinateSystem = "cartesian_y_up";

/**
 * Explicit axis and origin convention for normalized document space:
 * - +X points right
 * - +Y points up
 * - Origin (0, 0) is the canonical document origin (not assumed to be bottom-left of bounds;
 *   native CAD drawings may have negative coordinates and arbitrary origins).
 */
export interface IRCoordinateConvention {
  axis_x: "right";
  axis_y: "up";
  origin: "document_origin";
}

export type Point2D = [number, number];

/**
 * Axis-aligned bounding box in normalized document coordinates (measured in `document.units`).
 * Supports negative CAD coordinates and non-(0, 0) origins.
 */
export interface IRDocumentBounds {
  min_x: number;
  min_y: number;
  max_x: number;
  max_y: number;
}

/**
 * Source raster dimensions in pixels (top-left origin, +X right, +Y down),
 * strictly distinct from normalized document `units` and `bounds`.
 */
export interface IRRasterDimensions {
  width_px: number;
  height_px: number;
}

export interface IRResidualError {
  rms: number;
  max: number;
  units: IRUnit;
}

export type IRTransform2D =
  | {
      model: "affine";
      /** Row-major 2x3 matrix [[a, b, tx], [c, d, ty]]: [x', y'] = [a*x + b*y + tx, c*x + d*y + ty]. */
      matrix: [[number, number, number], [number, number, number]];
      residual_error?: IRResidualError | null;
    }
  | {
      model: "homography";
      /** Row-major 3x3 projective matrix in homogeneous coordinates for perspective scans. */
      matrix: [
        [number, number, number],
        [number, number, number],
        [number, number, number],
      ];
      residual_error?: IRResidualError | null;
    };

export interface IRCoordinateTransforms {
  /** Transform from raster pixel space (top-left origin, +X right, +Y down) to normalized document space (cartesian_y_up). */
  raster_to_document?: IRTransform2D | null;
  /** Optional transform from normalized document space to physical millimeters when calibrated. */
  document_to_physical_mm?: IRTransform2D | null;
}

export type CalibrationStatus = "uncalibrated" | "calibrated";

export type CalibrationMode =
  | "none"
  | "two_point"
  | "multi_point"
  | "ocr_assisted"
  | "native_cad";

export interface IRCalibrationReferencePoint {
  id?: string;
  source_px?: Point2D | null;
  document_pt: Point2D;
  physical_mm?: Point2D | null;
}

export interface IRCalibrationMeasurement {
  start: Point2D;
  end: Point2D;
  expected_length: number;
  units: Exclude<IRUnit, "px" | "unknown">;
}

export interface IRCalibration {
  status: CalibrationStatus;
  mode: CalibrationMode;
  confirmed_by_user: boolean;
  /** Scale factor [sx, sy] in document units per raster pixel; supports anisotropic scans. */
  units_per_px?: [number, number] | null;
  /** Scale factor [mx, my] in physical millimeters per document unit when physical scale is known. */
  mm_per_document_unit?: [number, number] | null;
  reference_points?: IRCalibrationReferencePoint[] | null;
  reference_measurements?: IRCalibrationMeasurement[] | null;
  residual_error?: IRResidualError | null;
  notes?: string | null;
}

export interface IRDocumentHeader {
  id: string;
  /** Units of normalized document coordinates (never assumed equal to raster pixels). */
  units: IRUnit;
  coordinate_system: IRCoordinateSystem;
  coordinate_convention?: IRCoordinateConvention;
  bounds: IRDocumentBounds;
  raster_dimensions?: IRRasterDimensions | null;
  transforms?: IRCoordinateTransforms | null;
  calibration?: IRCalibration | null;
}

export type ReviewStatus =
  | "needs_review"
  | "accepted"
  | "rejected"
  | "manually_edited";

export type SourceMethod =
  | "raster_detection"
  | "vector_pdf_extraction"
  | "dxf_native"
  | "dwg_adapter"
  | "manual_input";

export type SourceRegionCoordinateSpace =
  | "raster_px"
  | "pdf_page_pt"
  | "document";

export interface SourceProvenance {
  method: SourceMethod;
  source_file_id?: string | null;
  page_index?: number | null;
  source_entity_handle?: string | null;
  /** Bounding region [x_min, y_min, x_max, y_max] in `region_coordinate_space`. */
  region?: [number, number, number, number] | null;
  region_coordinate_space?: SourceRegionCoordinateSpace | null;
  algorithm_name?: string | null;
  algorithm_version?: string | null;
  derived_from?: string[] | null;
  metadata?: Record<string, unknown> | null;
}

/**
 * Arc sweep direction from `start_angle_deg` to `end_angle_deg`.
 * Convention in `cartesian_y_up`:
 * - 0° points along +X (1, 0)
 * - Positive angles increase counterclockwise (+Y = 90°, -X = 180°, -Y = 270°)
 * - Minor (<180°) vs major (>180°) arcs are uniquely determined by the angular span in `sweep_direction`.
 */
export type ArcSweepDirection = "clockwise" | "counterclockwise";

export type DimensionType =
  | "linear"
  | "aligned"
  | "angular"
  | "radial"
  | "diameter";

interface DimensionGeometryBase {
  dimension_type: DimensionType;
  text_position: Point2D;
  display_text: string;
  measured_value?: number | null;
  units?: IRUnit | null;
}

export type DimensionGeometry =
  | (DimensionGeometryBase & {
      dimension_type: "linear";
      start: Point2D;
      end: Point2D;
      dimension_line_point?: Point2D | null;
      angle_deg?: number | null;
    })
  | (DimensionGeometryBase & {
      dimension_type: "aligned";
      start: Point2D;
      end: Point2D;
      offset_point?: Point2D | null;
    })
  | (DimensionGeometryBase & {
      dimension_type: "angular";
      vertex: Point2D;
      first_arm_point: Point2D;
      second_arm_point: Point2D;
      arc_point?: Point2D | null;
    })
  | (DimensionGeometryBase & {
      dimension_type: "radial";
      center: Point2D;
      chord_point: Point2D;
      leader_length?: number | null;
    })
  | (DimensionGeometryBase & {
      dimension_type: "diameter";
      center: Point2D;
      first_point: Point2D;
      second_point: Point2D;
    });

interface IREntityBase {
  id: string;
  layer: string;
  source: SourceProvenance;
  /** Optional/nullable: native CAD geometry may not have an AI confidence score. */
  confidence?: number | null;
  review_status: ReviewStatus;
  attributes: Record<string, unknown>;
}

export type IREntity =
  | (IREntityBase & {
      type: "point";
      geometry: { position: Point2D };
    })
  | (IREntityBase & {
      type: "line";
      geometry: { start: Point2D; end: Point2D };
    })
  | (IREntityBase & {
      type: "polyline";
      geometry: { points: Point2D[]; closed: boolean };
    })
  | (IREntityBase & {
      type: "circle";
      geometry: { center: Point2D; radius: number };
    })
  | (IREntityBase & {
      type: "arc";
      geometry: {
        center: Point2D;
        radius: number;
        start_angle_deg: number;
        end_angle_deg: number;
        sweep_direction: ArcSweepDirection;
      };
    })
  | (IREntityBase & {
      type: "ellipse";
      geometry: {
        center: Point2D;
        rx: number;
        ry: number;
        rotation_deg: number;
      };
    })
  | (IREntityBase & {
      type: "polygon";
      geometry: { outer_ring: Point2D[]; holes?: Point2D[][] };
    })
  | (IREntityBase & {
      type: "spline";
      geometry: {
        control_points: Point2D[];
        degree: number;
        knots?: number[];
        closed: boolean;
      };
    })
  | (IREntityBase & {
      type: "text";
      geometry: {
        anchor: Point2D;
        content: string;
        height: number;
        rotation_deg: number;
      };
    })
  | (IREntityBase & {
      type: "dimension";
      geometry: DimensionGeometry;
    })
  | (IREntityBase & {
      type: "image_reference";
      geometry: {
        origin: Point2D;
        width: number;
        height: number;
        uri: string;
      };
    });

export type IREntityType = IREntity["type"];

export const SUPPORTED_IR_ENTITY_TYPES: readonly IREntityType[] = [
  "point",
  "line",
  "polyline",
  "circle",
  "arc",
  "ellipse",
  "polygon",
  "spline",
  "text",
  "dimension",
  "image_reference",
] as const;

export const SUPPORTED_DIMENSION_TYPES: readonly DimensionType[] = [
  "linear",
  "aligned",
  "angular",
  "radial",
  "diameter",
] as const;

export const SUPPORTED_REVIEW_STATUSES: readonly ReviewStatus[] = [
  "needs_review",
  "accepted",
  "rejected",
  "manually_edited",
] as const;

export interface IRDocument {
  schema_version: typeof IR_SCHEMA_VERSION;
  document: IRDocumentHeader;
  entities: IREntity[];
}
