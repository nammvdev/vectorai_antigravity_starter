from dataclasses import dataclass

from app.preprocessing import PreprocessingResult, deskewed_to_original_point

Point2D = tuple[float, float]


@dataclass(frozen=True)
class RasterToDocumentMapper:
    """Explicit 2-stage coordinate mapper:
    1. deskewed raster pixels (+X right, +Y down) -> original raster pixels (+X right, +Y down)
    2. original raster pixels -> IR v1.0 document coordinates (cartesian_y_up, +X right, +Y up)
    """

    original_width_px: int
    original_height_px: int
    preprocessing: PreprocessingResult

    def deskewed_to_original(self, point_deskewed: Point2D) -> Point2D:
        return deskewed_to_original_point(self.preprocessing, point_deskewed)

    def original_to_document(self, point_original: Point2D) -> list[float]:
        x_orig, y_orig = point_original
        return [float(x_orig), float(self.original_height_px) - float(y_orig)]

    def deskewed_to_document(self, point_deskewed: Point2D) -> list[float]:
        orig = self.deskewed_to_original(point_deskewed)
        return self.original_to_document(orig)

    def document_to_original(self, point_document: list[float] | Point2D) -> Point2D:
        x_doc, y_doc = float(point_document[0]), float(point_document[1])
        return (x_doc, float(self.original_height_px) - y_doc)

    def raster_to_document_matrix(self) -> list[list[float]]:
        """2x3 affine matrix mapping original raster [x, y, 1]^T -> cartesian_y_up [x, H - y]^T."""
        return [
            [1.0, 0.0, 0.0],
            [0.0, -1.0, float(self.original_height_px)],
        ]

    def original_region_for_deskewed_points(
        self,
        points_deskewed: list[Point2D],
    ) -> list[float]:
        """Compute [x_min, y_min, x_max, y_max] in original raster pixel coordinates."""
        orig_pts = [self.deskewed_to_original(pt) for pt in points_deskewed]
        xs = [p[0] for p in orig_pts]
        ys = [p[1] for p in orig_pts]
        return [
            float(min(xs)),
            float(min(ys)),
            float(max(xs)),
            float(max(ys)),
        ]
