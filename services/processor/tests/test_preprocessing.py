import math
import struct
import zlib

import cv2
import numpy as np
import pytest

from app.image_loader import (
    ImageValidationError,
    _normalize_to_bgr,
    load_and_validate_image,
    sanitize_filename,
)
from app.preprocessing import (
    PreprocessingConfig,
    deskewed_to_original_point,
    original_to_deskewed_point,
    preprocess_image,
)


def _encode_png(image: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".png", image)
    assert ok
    return buf.tobytes()


def _encode_jpeg(image: np.ndarray) -> bytes:
    ok, buf = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok
    return buf.tobytes()


def _build_synthetic_png_with_ihdr(
    width_px: int,
    height_px: int,
    *,
    bit_depth: int = 8,
    color_type: int = 6,
) -> bytes:
    """Build minimal PNG bytes with arbitrary IHDR dimensions (without allocating pixels)."""
    ihdr_data = struct.pack(">IIBBBBB", width_px, height_px, bit_depth, color_type, 0, 0, 0)
    ihdr_crc = zlib.crc32(b"IHDR" + ihdr_data) & 0xFFFFFFFF
    ihdr_chunk = struct.pack(">I", 13) + b"IHDR" + ihdr_data + struct.pack(">I", ihdr_crc)
    iend_crc = zlib.crc32(b"IEND") & 0xFFFFFFFF
    iend_chunk = struct.pack(">I", 0) + b"IEND" + struct.pack(">I", iend_crc)
    return b"\x89PNG\r\n\x1a\n" + ihdr_chunk + iend_chunk


def _build_synthetic_jpeg_header(width_px: int, height_px: int, components: int = 3) -> bytes:
    """Build minimal JPEG SOI + SOF0 header bytes with arbitrary dimensions."""
    sof_payload = struct.pack(">BHHB", 8, height_px, width_px, components) + (
        b"\x01\x11\x00" * components
    )
    sof_segment = b"\xff\xc0" + struct.pack(">H", len(sof_payload) + 2) + sof_payload
    return b"\xff\xd8" + sof_segment + b"\xff\xd9"


def _inject_exif_orientation(
    jpeg_bytes: bytes,
    orientation: int,
    *,
    endian: str = "II",
) -> bytes:
    """Insert an APP1 Exif TIFF IFD0 segment with Orientation tag 0x0112."""
    fmt_prefix = "<" if endian == "II" else ">"
    tiff = bytearray(b"II\x2a\x00" if endian == "II" else b"MM\x00\x2a")
    tiff += struct.pack(f"{fmt_prefix}I", 8)
    tiff += struct.pack(f"{fmt_prefix}H", 1)
    tiff += struct.pack(f"{fmt_prefix}HHI", 0x0112, 3, 1)
    tiff += struct.pack(f"{fmt_prefix}HH", orientation, 0)
    tiff += struct.pack(f"{fmt_prefix}I", 0)
    app1_payload = b"Exif\x00\x00" + bytes(tiff)
    app1 = b"\xff\xe1" + struct.pack(">H", len(app1_payload) + 2) + app1_payload
    return jpeg_bytes[:2] + app1 + jpeg_bytes[2:]


def test_load_and_validate_png_and_jpeg() -> None:
    canvas = np.full((120, 200, 3), 255, dtype=np.uint8)
    cv2.line(canvas, (20, 60), (180, 60), (0, 0, 0), 2)

    png_loaded = load_and_validate_image(
        _encode_png(canvas),
        filename="../unsafe\\drawing.png",
        declared_mime="image/png",
    )
    assert png_loaded.detected_format == "png"
    assert png_loaded.width_px == 200
    assert png_loaded.height_px == 120
    assert png_loaded.original_channels == 3
    assert png_loaded.safe_filename == "drawing.png"

    jpg_loaded = load_and_validate_image(
        _encode_jpeg(canvas),
        filename="scan.jpg",
        declared_mime="image/jpeg",
    )
    assert jpg_loaded.detected_format == "jpeg"
    assert jpg_loaded.width_px == 200
    assert jpg_loaded.height_px == 120
    assert jpg_loaded.original_channels == 3


def test_transparent_png_and_gray_alpha_composite_onto_white() -> None:
    bgra = np.zeros((100, 100, 4), dtype=np.uint8)
    # Opaque black horizontal line + semi-transparent stroke on transparent background.
    cv2.line(bgra, (10, 50), (90, 50), (0, 0, 0, 255), 2)
    bgra[20, 20] = [0, 0, 0, 128]

    loaded = load_and_validate_image(_encode_png(bgra), filename="alpha.png")
    assert loaded.original_channels == 4
    assert int(loaded.image_bgr[10, 10, 0]) == 255
    assert int(loaded.image_bgr[50, 50, 0]) == 0
    assert 120 <= int(loaded.image_bgr[20, 20, 0]) <= 135

    # Also verify 2-channel Gray+Alpha normalization helper.
    gray_alpha = np.zeros((20, 20, 2), dtype=np.uint8)
    gray_alpha[10, 10] = [0, 255]
    bgr_from_ga, channels = _normalize_to_bgr(gray_alpha)
    assert channels == 2
    assert int(bgr_from_ga[0, 0, 0]) == 255
    assert int(bgr_from_ga[10, 10, 0]) == 0


def test_image_loader_rejects_invalid_inputs_and_decompression_bombs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    with pytest.raises(ImageValidationError) as empty_err:
        load_and_validate_image(b"", filename="empty.png")
    assert empty_err.value.code == "empty_file"

    with pytest.raises(ImageValidationError) as magic_err:
        load_and_validate_image(b"not an image", filename="fake.png")
    assert magic_err.value.code == "invalid_magic_bytes"

    canvas = np.full((32, 32, 3), 255, dtype=np.uint8)
    png_bytes = _encode_png(canvas)
    with pytest.raises(ImageValidationError) as mime_err:
        load_and_validate_image(
            png_bytes, filename="test.png", declared_mime="image/jpeg"
        )
    assert mime_err.value.code == "mime_mismatch"

    with pytest.raises(ImageValidationError) as size_err:
        load_and_validate_image(png_bytes, filename="test.png", max_bytes=10)
    assert size_err.value.code == "file_too_large"

    assert sanitize_filename("dir/sub/my plan (1).png") == "my_plan__1_.png"

    # Prove cv2.imdecode is never invoked for oversized PNG/JPEG header bombs.
    def _fail_if_decoded(*_args: object, **_kwargs: object) -> None:
        raise AssertionError("cv2.imdecode must not run on decompression bombs")

    monkeypatch.setattr(cv2, "imdecode", _fail_if_decoded)

    png_bomb = _build_synthetic_png_with_ihdr(50_000, 50_000, bit_depth=8, color_type=6)
    with pytest.raises(ImageValidationError) as png_bomb_err:
        load_and_validate_image(png_bomb, filename="bomb.png")
    assert png_bomb_err.value.code == "decompression_bomb"

    jpg_bomb = _build_synthetic_jpeg_header(10_000, 10_000, components=3)
    with pytest.raises(ImageValidationError) as jpg_bomb_err:
        load_and_validate_image(jpg_bomb, filename="bomb.jpg")
    assert jpg_bomb_err.value.code == "decompression_bomb"


def test_preprocess_removes_salt_pepper_noise_and_keeps_diagonal_unrotated() -> None:
    rng = np.random.default_rng(42)
    canvas = np.full((240, 320, 3), 255, dtype=np.uint8)
    # Intentional 45-degree diagonal line must NOT be rotated as scan skew.
    cv2.line(canvas, (60, 40), (220, 200), (0, 0, 0), 3)

    noise_ys = rng.integers(0, 240, size=140)
    noise_xs = rng.integers(0, 320, size=140)
    canvas[noise_ys, noise_xs] = 0

    result = preprocess_image(
        canvas,
        PreprocessingConfig(
            denoise_method="median",
            denoise_kernel_size=3,
            threshold_method="otsu",
            enable_deskew=True,
        ),
    )

    assert result.light_background_detected is True
    assert result.deskew_transform.applied is False
    assert result.deskew_transform.angle_deg == 0.0
    assert result.deskew_transform.canvas_expanded is False
    assert result.deskew_transform.processed_width_px == 320
    assert result.deskew_transform.processed_height_px == 240
    fg_pixels = int(np.count_nonzero(result.deskewed_binary_fg))
    assert 300 < fg_pixels < 1200


def test_preprocess_handles_dark_background_drawings() -> None:
    canvas = np.zeros((160, 240, 3), dtype=np.uint8)
    cv2.line(canvas, (30, 80), (210, 80), (255, 255, 255), 2)

    result = preprocess_image(canvas)
    assert result.light_background_detected is False
    assert int(result.deskewed_binary_fg[80, 120]) == 255
    assert int(result.deskewed_binary_fg[10, 10]) == 0


def test_preprocess_deskews_tilted_grid_and_preserves_coordinate_roundtrip() -> None:
    canvas = np.full((300, 400, 3), 255, dtype=np.uint8)
    angle_rad = np.deg2rad(4.0)
    p1 = (60, 80)
    p2 = (340, int(round(80 + 280 * np.tan(angle_rad))))
    p3 = (60, 220)
    p4 = (340, int(round(220 + 280 * np.tan(angle_rad))))
    cv2.line(canvas, p1, p2, (0, 0, 0), 2)
    cv2.line(canvas, p3, p4, (0, 0, 0), 2)
    cv2.line(canvas, p1, p3, (0, 0, 0), 2)
    cv2.line(canvas, p2, p4, (0, 0, 0), 2)

    result = preprocess_image(canvas)
    tf = result.deskew_transform
    assert tf.applied is True
    assert 3.0 <= tf.angle_deg <= 5.0
    assert tf.canvas_expanded is True
    assert tf.processed_width_px > tf.original_width_px
    assert tf.processed_height_px > tf.original_height_px

    # Verify post-deskew top edge is horizontal within < 1 deg.
    top_band_limit = tf.processed_height_px // 2
    ys, xs = np.where(result.deskewed_binary_fg[:top_band_limit, :] > 0)
    assert len(xs) > 50
    slope, _ = np.polyfit(xs, ys, 1)
    residual_deg = abs(float(np.degrees(np.arctan(slope))))
    assert residual_deg < 1.0

    # Verify exact mathematical inverse and foreground alignment for landmark p2.
    dx_pt = original_to_deskewed_point(result, (float(p2[0]), float(p2[1])))
    rx, ry = int(round(dx_pt[0])), int(round(dx_pt[1]))
    assert 0 <= rx < tf.processed_width_px
    assert 0 <= ry < tf.processed_height_px
    # Foreground exists within 1px neighborhood of mapped landmark in deskewed image.
    patch = result.deskewed_binary_fg[max(0, ry - 1) : ry + 2, max(0, rx - 1) : rx + 2]
    assert np.any(patch > 0)

    recovered = deskewed_to_original_point(result, dx_pt)
    assert math.hypot(recovered[0] - p2[0], recovered[1] - p2[1]) < 1e-9


def test_preprocess_border_hugging_lines_are_not_clipped_when_deskewed() -> None:
    # Draw lines just 3px inside the image borders tilted by +6 degrees so rotation
    # without canvas expansion would clip corners outside the original 240x160 frame.
    width, height = 240, 160
    canvas = np.full((height, width, 3), 255, dtype=np.uint8)
    angle_rad = np.deg2rad(6.0)

    # Top-left to top-right near top edge, and bottom-left to bottom-right near bottom edge.
    top_left = (8, 4)
    top_right = (232, int(round(4 + 224 * np.tan(angle_rad))))
    bot_left = (8, int(round(155 - 224 * np.tan(angle_rad))))
    bot_right = (232, 155)
    cv2.line(canvas, top_left, top_right, (0, 0, 0), 2)
    cv2.line(canvas, bot_left, bot_right, (0, 0, 0), 2)
    cv2.line(canvas, top_left, bot_left, (0, 0, 0), 2)
    cv2.line(canvas, top_right, bot_right, (0, 0, 0), 2)

    result = preprocess_image(canvas)
    tf = result.deskew_transform
    assert tf.applied is True
    assert tf.canvas_expanded is True

    # Every original corner landmark must remain strictly inside the expanded canvas
    # and preserve foreground strokes without border clipping.
    for corner in (top_left, top_right, bot_left, bot_right):
        mapped = original_to_deskewed_point(result, (float(corner[0]), float(corner[1])))
        mx, my = int(round(mapped[0])), int(round(mapped[1]))
        assert 0 <= mx < tf.processed_width_px
        assert 0 <= my < tf.processed_height_px
        patch = result.deskewed_binary_fg[max(0, my - 2) : my + 3, max(0, mx - 2) : mx + 3]
        assert np.any(patch > 0), f"Border corner {corner} was clipped at {(mx, my)}"

        restored = deskewed_to_original_point(result, mapped)
        assert math.hypot(restored[0] - corner[0], restored[1] - corner[1]) < 1e-9


@pytest.mark.parametrize(
    ("orientation", "expected_size", "expected_marker_quadrant"),
    [
        (1, (160, 80), "top_left"),
        (3, (160, 80), "bottom_right"),  # 180 deg
        (6, (80, 160), "top_right"),     # 90 deg CW
        (8, (80, 160), "bottom_left"),   # 270 deg CW (90 deg CCW)
    ],
)
def test_jpeg_exif_orientation_normalizes_dimensions_and_pixels_once(
    orientation: int,
    expected_size: tuple[int, int],
    expected_marker_quadrant: str,
) -> None:
    # Stored raw image is 160x80 with a dark block in the stored top-left corner.
    raw_img = np.full((80, 160, 3), 255, dtype=np.uint8)
    raw_img[4:20, 4:24] = 0
    jpeg_with_exif = _inject_exif_orientation(_encode_jpeg(raw_img), orientation)

    loaded = load_and_validate_image(
        jpeg_with_exif,
        filename=f"orient_{orientation}.jpg",
        declared_mime="image/jpeg",
    )
    assert loaded.exif_orientation == orientation
    assert (loaded.width_px, loaded.height_px) == expected_size
    assert loaded.image_bgr.shape[:2] == (expected_size[1], expected_size[0])

    # Verify marker moved to the expected normalized visual quadrant (not unrotated or double-rotated).
    h, w = loaded.height_px, loaded.width_px
    quadrants = {
        "top_left": loaded.image_bgr[: h // 2, : w // 2],
        "top_right": loaded.image_bgr[: h // 2, w // 2 :],
        "bottom_left": loaded.image_bgr[h // 2 :, : w // 2],
        "bottom_right": loaded.image_bgr[h // 2 :, w // 2 :],
    }
    dark_quadrant = min(quadrants, key=lambda name: float(np.mean(quadrants[name])))
    assert dark_quadrant == expected_marker_quadrant


def test_jpeg_exif_big_endian_and_grayscale_channel_preservation() -> None:
    gray = np.full((64, 128), 255, dtype=np.uint8)
    gray[4:20, 4:20] = 0
    ok, buf = cv2.imencode(".jpg", gray, [int(cv2.IMWRITE_JPEG_QUALITY), 95])
    assert ok
    jpeg_mm = _inject_exif_orientation(buf.tobytes(), 6, endian="MM")

    loaded = load_and_validate_image(jpeg_mm, filename="gray_rot90.jpg", declared_mime="image/jpeg")
    assert loaded.exif_orientation == 6
    assert loaded.original_channels == 1
    assert (loaded.width_px, loaded.height_px) == (64, 128)
    # Dark square originally at top-left (y=4..20, x=4..20) rotates 90 deg CW to top-right.
    assert float(np.mean(loaded.image_bgr[:32, 32:])) < float(np.mean(loaded.image_bgr[:32, :32]))
