import assert from "node:assert/strict";
import test from "node:test";
import {
  IR_SCHEMA_VERSION,
  SUPPORTED_DIMENSION_TYPES,
  SUPPORTED_IR_ENTITY_TYPES,
  SUPPORTED_REVIEW_STATUSES,
  isProcessingErrorResponse,
  type IRDocument,
  type IREntity,
  type ProcessSuccessResponse,
} from "./index.js";
import {
  validateIRDocument,
  validateIRSchema,
  validateProcessSuccessResponse,
} from "./validate.js";

function createValidBaseDocument(): IRDocument {
  return {
    schema_version: "1.0",
    document: {
      id: "doc_cad_negative_bounds",
      units: "mm",
      coordinate_system: "cartesian_y_up",
      coordinate_convention: {
        axis_x: "right",
        axis_y: "up",
        origin: "document_origin",
      },
      bounds: {
        min_x: -2500.5,
        min_y: -1200.0,
        max_x: 7500.5,
        max_y: 6800.0,
      },
      raster_dimensions: {
        width_px: 4961,
        height_px: 3508,
      },
      transforms: {
        raster_to_document: {
          model: "affine",
          matrix: [
            [2.016, 0.0, -2500.5],
            [0.0, -2.28, 6800.0],
          ],
          residual_error: {
            rms: 0.42,
            max: 0.95,
            units: "mm",
          },
        },
        document_to_physical_mm: {
          model: "homography",
          matrix: [
            [1.0, 0.0, 0.0],
            [0.0, 1.0, 0.0],
            [0.0, 0.0, 1.0],
          ],
          residual_error: null,
        },
      },
      calibration: {
        status: "calibrated",
        mode: "two_point",
        confirmed_by_user: true,
        units_per_px: [2.016, 2.28],
        mm_per_document_unit: [1.0, 1.0],
        reference_points: [
          {
            id: "ref_1",
            source_px: [100, 3400],
            document_pt: [-2298.9, -952.0],
            physical_mm: [-2298.9, -952.0],
          },
        ],
        reference_measurements: [
          {
            start: [0, 0],
            end: [1000, 0],
            expected_length: 1000,
            units: "mm",
          },
        ],
        residual_error: {
          rms: 0.42,
          max: 0.95,
          units: "mm",
        },
        notes: "Verified against title block scale bar",
      },
    },
    entities: [],
  };
}

function createAllPrimitiveFixtures(): IREntity[] {
  return [
    {
      id: "ent_point_1",
      type: "point",
      geometry: { position: [-100, -50] },
      layer: "datum",
      source: {
        method: "dxf_native",
        source_file_id: "file_dxf_01",
        source_entity_handle: "1A4",
      },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_line_1",
      type: "line",
      geometry: { start: [-500, 0], end: [500, 0] },
      layer: "walls",
      source: {
        method: "raster_detection",
        source_file_id: "file_png_01",
        page_index: 0,
        region: [120, 400, 820, 415],
        region_coordinate_space: "raster_px",
        algorithm_name: "lsd_line_fit",
        algorithm_version: "0.1.0",
        derived_from: ["raw_seg_1", "raw_seg_2"],
      },
      confidence: 0.94,
      review_status: "needs_review",
      attributes: { stroke_width_mm: 0.35 },
    },
    {
      id: "ent_polyline_1",
      type: "polyline",
      geometry: {
        points: [
          [0, 0],
          [100, 0],
          [100, 100],
        ],
        closed: false,
      },
      layer: "walls",
      source: { method: "vector_pdf_extraction", page_index: 2 },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_circle_1",
      type: "circle",
      geometry: { center: [250, -300], radius: 75 },
      layer: "columns",
      source: { method: "dxf_native", source_entity_handle: "2B0" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_arc_minor_ccw",
      type: "arc",
      geometry: {
        center: [0, 0],
        radius: 100,
        start_angle_deg: 0,
        end_angle_deg: 90,
        sweep_direction: "counterclockwise",
      },
      layer: "doors",
      source: { method: "manual_input" },
      confidence: null,
      review_status: "manually_edited",
      attributes: { swing: "90deg_minor_ccw" },
    },
    {
      id: "ent_arc_major_cw",
      type: "arc",
      geometry: {
        center: [0, 0],
        radius: 100,
        start_angle_deg: 0,
        end_angle_deg: 90,
        sweep_direction: "clockwise",
      },
      layer: "arcs",
      source: { method: "dxf_native", source_entity_handle: "3C1" },
      confidence: null,
      review_status: "accepted",
      attributes: { note: "270deg major arc clockwise from 0 to 90" },
    },
    {
      id: "ent_ellipse_1",
      type: "ellipse",
      geometry: { center: [400, 400], rx: 120, ry: 60, rotation_deg: 30 },
      layer: "fixtures",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_polygon_1",
      type: "polygon",
      geometry: {
        outer_ring: [
          [0, 0],
          [500, 0],
          [500, 500],
          [0, 500],
        ],
        holes: [
          [
            [100, 100],
            [200, 100],
            [200, 200],
            [100, 200],
          ],
        ],
      },
      layer: "slabs",
      source: { method: "vector_pdf_extraction" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_spline_1",
      type: "spline",
      geometry: {
        control_points: [
          [0, 0],
          [50, 120],
          [150, 120],
          [200, 0],
        ],
        degree: 3,
        knots: [0, 0, 0, 0, 1, 1, 1, 1],
        closed: false,
      },
      layer: "contours",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_text_1",
      type: "text",
      geometry: {
        anchor: [-100, 500],
        content: "ROOM 101",
        height: 25,
        rotation_deg: 0,
      },
      layer: "annotations",
      source: {
        method: "raster_detection",
        region: [100, 100, 300, 140],
        region_coordinate_space: "raster_px",
        algorithm_name: "paddle_ocr",
        algorithm_version: "2.8",
      },
      confidence: 0.88,
      review_status: "needs_review",
      attributes: {},
    },
    {
      id: "ent_dim_linear",
      type: "dimension",
      geometry: {
        dimension_type: "linear",
        start: [0, 0],
        end: [1000, 250],
        dimension_line_point: [0, -150],
        angle_deg: 0,
        text_position: [500, -130],
        display_text: "1000",
        measured_value: 1000,
        units: "mm",
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_dim_aligned",
      type: "dimension",
      geometry: {
        dimension_type: "aligned",
        start: [0, 0],
        end: [300, 400],
        offset_point: [220, 460],
        text_position: [150, 250],
        display_text: "500",
        measured_value: 500,
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_dim_angular",
      type: "dimension",
      geometry: {
        dimension_type: "angular",
        vertex: [0, 0],
        first_arm_point: [100, 0],
        second_arm_point: [0, 100],
        arc_point: [40, 40],
        text_position: [45, 45],
        display_text: "90°",
        measured_value: 90,
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_dim_radial",
      type: "dimension",
      geometry: {
        dimension_type: "radial",
        center: [250, -300],
        chord_point: [325, -300],
        leader_length: 20,
        text_position: [345, -290],
        display_text: "R75",
        measured_value: 75,
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_dim_diameter",
      type: "dimension",
      geometry: {
        dimension_type: "diameter",
        center: [250, -300],
        first_point: [175, -300],
        second_point: [325, -300],
        text_position: [250, -280],
        display_text: "Ø150",
        measured_value: 150,
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
    {
      id: "ent_image_ref_1",
      type: "image_reference",
      geometry: {
        origin: [-2500.5, -1200.0],
        width: 10001.0,
        height: 8000.0,
        uri: "local://uploads/scan_01.png",
      },
      layer: "reference_raster",
      source: { method: "manual_input" },
      confidence: null,
      review_status: "accepted",
      attributes: {},
    },
  ];
}

test("IR v1.0 contract constants match specification", () => {
  assert.equal(IR_SCHEMA_VERSION, "1.0");
  assert.equal(SUPPORTED_IR_ENTITY_TYPES.length, 11);
  assert.deepEqual(SUPPORTED_DIMENSION_TYPES, [
    "linear",
    "aligned",
    "angular",
    "radial",
    "diameter",
  ]);
  assert.deepEqual(SUPPORTED_REVIEW_STATUSES, [
    "needs_review",
    "accepted",
    "rejected",
    "manually_edited",
  ]);
});

test("AJV validates complete IR v1.0 fixture with all 11 entity types and 5 dimension types", () => {
  const doc = createValidBaseDocument();
  doc.entities = createAllPrimitiveFixtures();

  const schemaResult = validateIRSchema(doc);
  assert.equal(schemaResult.valid, true, JSON.stringify(schemaResult.errors));

  const fullResult = validateIRDocument(doc);
  assert.equal(fullResult.valid, true, JSON.stringify(fullResult.errors));
});

test("AJV validates minimal uncalibrated raster document with px units", () => {
  const doc: IRDocument = {
    schema_version: "1.0",
    document: {
      id: "doc_uncalibrated_px",
      units: "px",
      coordinate_system: "cartesian_y_up",
      bounds: { min_x: 0, min_y: 0, max_x: 1920, max_y: 1080 },
      raster_dimensions: { width_px: 1920, height_px: 1080 },
      calibration: {
        status: "uncalibrated",
        mode: "none",
        confirmed_by_user: false,
      },
    },
    entities: [],
  };

  assert.equal(validateIRDocument(doc).valid, true);
});

test("AJV rejects document missing bounds or containing legacy width/height", () => {
  const missingBounds = {
    schema_version: "1.0",
    document: {
      id: "doc_bad",
      units: "mm",
      coordinate_system: "cartesian_y_up",
      width: 1000,
      height: 800,
    },
    entities: [],
  };

  const result = validateIRSchema(missingBounds);
  assert.equal(result.valid, false);
});

test("AJV rejects arc without sweep_direction or with invalid sweep_direction", () => {
  const doc = createValidBaseDocument() as unknown as {
    schema_version: string;
    document: unknown;
    entities: unknown[];
  };
  doc.entities = [
    {
      id: "arc_missing_sweep",
      type: "arc",
      geometry: {
        center: [0, 0],
        radius: 50,
        start_angle_deg: 0,
        end_angle_deg: 90,
      },
      layer: "arcs",
      source: { method: "dxf_native" },
      review_status: "needs_review",
      attributes: {},
    },
  ];

  assert.equal(validateIRSchema(doc).valid, false);
});

test("Semantic validation rejects degenerate bounds and 0/360-degree arc", () => {
  const badBounds = createValidBaseDocument();
  badBounds.document.bounds = { min_x: 100, min_y: 0, max_x: 100, max_y: 200 };
  const boundsResult = validateIRDocument(badBounds);
  assert.equal(boundsResult.valid, false);
  assert.ok(boundsResult.errors[0].includes("max_x"));

  const degenerateArc = createValidBaseDocument();
  degenerateArc.entities = [
    {
      id: "arc_full_circle",
      type: "arc",
      geometry: {
        center: [0, 0],
        radius: 100,
        start_angle_deg: 45,
        end_angle_deg: 405,
        sweep_direction: "counterclockwise",
      },
      layer: "arcs",
      source: { method: "dxf_native" },
      review_status: "needs_review",
      attributes: {},
    },
  ];
  const arcResult = validateIRDocument(degenerateArc);
  assert.equal(arcResult.valid, false);
  assert.ok(arcResult.errors[0].includes("non-zero sweep"));
});

test("AJV rejects dimension with mismatched dimension_type geometry", () => {
  const doc = createValidBaseDocument() as unknown as {
    schema_version: string;
    document: unknown;
    entities: unknown[];
  };
  doc.entities = [
    {
      id: "dim_bad_angular",
      type: "dimension",
      geometry: {
        dimension_type: "angular",
        start: [0, 0],
        end: [100, 0],
        text_position: [50, 10],
        display_text: "90°",
        measured_value: 90,
      },
      layer: "dimensions",
      source: { method: "dxf_native" },
      review_status: "needs_review",
      attributes: {},
    },
  ];

  assert.equal(validateIRSchema(doc).valid, false);
});

test("AJV rejects invalid provenance fields, unknown entity keys, and invalid affine matrix", () => {
  const badProvenance = createValidBaseDocument() as unknown as {
    schema_version: string;
    document: unknown;
    entities: unknown[];
  };
  badProvenance.entities = [
    {
      id: "ent_bad_prov",
      type: "point",
      geometry: { position: [0, 0] },
      layer: "0",
      source: {
        method: "raster_detection",
        page_index: -1,
      },
      confidence: 1.5,
      review_status: "needs_review",
      attributes: {},
    },
  ];
  assert.equal(validateIRSchema(badProvenance).valid, false);

  const badEntityKey = createValidBaseDocument() as unknown as {
    schema_version: string;
    document: unknown;
    entities: unknown[];
  };
  badEntityKey.entities = [
    {
      id: "ent_extra_key",
      type: "point",
      geometry: { position: [0, 0] },
      layer: "0",
      source: { method: "manual_input" },
      review_status: "accepted",
      attributes: {},
      unexpected_prop: true,
    },
  ];
  assert.equal(validateIRSchema(badEntityKey).valid, false);

  const badTransform = createValidBaseDocument() as unknown as {
    schema_version: string;
    document: { transforms: unknown };
    entities: unknown[];
  };
  badTransform.document.transforms = {
    raster_to_document: {
      model: "affine",
      matrix: [
        [1, 0, 0],
        [0, 1, 0],
        [0, 0, 1],
      ],
    },
  };
  assert.equal(validateIRSchema(badTransform).valid, false);
});

test("validateProcessSuccessResponse and isProcessingErrorResponse validate processor envelopes", () => {
  const irDoc = createValidBaseDocument();
  const validPayload: ProcessSuccessResponse = {
    success: true,
    data: {
      ir_document: irDoc,
      svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -6800 10001 8000"><metadata/></svg>',
      summary: {
        width_px: 4961,
        height_px: 3508,
        entity_count: 0,
        validation_passed: true,
        schema_version: "1.0",
        document_id: irDoc.document.id,
        detected_format: "png",
        units: "mm",
        deskew_applied: false,
        deskew_angle_deg: 0,
        svg_viewbox: "-2500.5 -6800 10001 8000",
      },
    },
  };

  assert.equal(validateProcessSuccessResponse(validPayload).valid, true);

  const malformed = {
    success: true,
    data: {
      ...validPayload.data,
      svg: "not-svg",
    },
  };
  assert.equal(validateProcessSuccessResponse(malformed).valid, false);

  assert.equal(
    isProcessingErrorResponse({
      success: false,
      error: { code: "empty_file", message: "Uploaded image is empty.", details: null },
    }),
    true
  );
  assert.equal(isProcessingErrorResponse({ detail: "FastAPI default error" }), false);
});
