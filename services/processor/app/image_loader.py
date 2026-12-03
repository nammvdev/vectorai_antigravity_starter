from dataclasses import dataclass
from pathlib import PurePosixPath
import re
from typing import Literal

import cv2
import numpy as np

ImageFormat = Literal["png", "jpeg"]

DEFAULT_MAX_IMAGE_BYTES = 20 * 1024 * 1024  # 20 MB compressed upload cap
MAX_IMAGE_DIMENSION_PX = 16_000
MAX_IMAGE_PIXELS = 64_000_000
MAX_DECODED_BYTES = 256 * 1024 * 1024  # 256 MB decoded pixel buffer cap

_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_JPEG_MAGIC = b"\xff\xd8\xff"

_ALLOWED_MIME_TO_FORMAT: dict[str, ImageFormat] = {
    "image/png": "png",
    "image/jpeg": "jpeg",
    "image/jpg": "jpeg",
}

_PNG_COLOR_TYPE_CHANNELS: dict[int, int] = {
    0: 1,  # Grayscale
    2: 3,  # RGB
    3: 1,  # Indexed palette (expands up to 4 when alpha tRNS present; handled conservatively)
    4: 2,  # Grayscale + Alpha
    6: 4,  # RGBA
}

_JPEG_SOF_MARKERS = frozenset(
    {
        0xC0,
        0xC1,
        0xC2,
        0xC3,
        0xC5,
        0xC6,
        0xC7,
        0xC9,
        0xCA,
        0xCB,
        0xCD,
        0xCE,
        0xCF,
    }
)


class ImageValidationError(ValueError):
    """Structured error raised when an uploaded raster image fails validation."""

    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class LoadedImage:
    """Validated and normalized 3-channel BGR raster image ready for preprocessing."""

    image_bgr: np.ndarray
    width_px: int
    height_px: int
    original_channels: int
    detected_format: ImageFormat
    safe_filename: str
    byte_size: int
    exif_orientation: int = 1


def sanitize_filename(filename: str | None) -> str:
    """Strip directory traversal and unsafe characters from an uploaded filename."""
    if not filename or not filename.strip():
        raise ImageValidationError("unsafe_filename", "Filename must not be empty.")

    normalized = filename.replace("\\", "/")
    base = PurePosixPath(normalized).name.strip()
    if not base or base in {".", ".."}:
        raise ImageValidationError("unsafe_filename", "Invalid filename.")

    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", base)
    if not cleaned or cleaned.startswith("."):
        raise ImageValidationError("unsafe_filename", "Invalid sanitized filename.")
    return cleaned[:128]


def detect_image_format(raw_bytes: bytes) -> ImageFormat:
    """Detect PNG or JPEG strictly from magic bytes."""
    if raw_bytes.startswith(_PNG_MAGIC):
        return "png"
    if raw_bytes.startswith(_JPEG_MAGIC):
        return "jpeg"
    raise ImageValidationError(
        "invalid_magic_bytes",
        "File signature does not match a supported PNG or JPEG image.",
    )


def _inspect_png_header(raw_bytes: bytes) -> tuple[int, int, int]:
    """Read (width_px, height_px, max_estimated_decoded_bytes) from PNG IHDR before decoding."""
    if len(raw_bytes) < 26 or raw_bytes[12:16] != b"IHDR":
        raise ImageValidationError(
            "decode_failed",
            "PNG header is missing a valid IHDR chunk.",
        )
    chunk_len = int.from_bytes(raw_bytes[8:12], "big")
    if chunk_len != 13:
        raise ImageValidationError(
            "decode_failed",
            f"PNG IHDR chunk has invalid length {chunk_len}.",
        )
    width_px = int.from_bytes(raw_bytes[16:20], "big")
    height_px = int.from_bytes(raw_bytes[20:24], "big")
    bit_depth = raw_bytes[24]
    color_type = raw_bytes[25]
    # Indexed PNG (type 3) may expand to RGBA if tRNS is present; estimate conservatively.
    channels = 4 if color_type == 3 else _PNG_COLOR_TYPE_CHANNELS.get(color_type, 4)
    bytes_per_channel = 2 if bit_depth == 16 else 1
    estimated_bytes = width_px * height_px * channels * bytes_per_channel
    return width_px, height_px, estimated_bytes


def _inspect_jpeg_header(raw_bytes: bytes) -> tuple[int, int, int]:
    """Read (width_px, height_px, max_estimated_decoded_bytes) from JPEG SOF marker before decoding."""
    n = len(raw_bytes)
    pos = 2  # Skip SOI (FF D8)
    while pos < n:
        while pos < n and raw_bytes[pos] != 0xFF:
            pos += 1
        while pos < n and raw_bytes[pos] == 0xFF:
            pos += 1
        if pos >= n:
            break
        marker = raw_bytes[pos]
        pos += 1

        if marker == 0x00 or (0xD0 <= marker <= 0xD8):
            continue
        if marker == 0xD9 or marker == 0xDA:  # EOI or SOS
            break
        if pos + 2 > n:
            break
        seg_len = int.from_bytes(raw_bytes[pos : pos + 2], "big")
        if seg_len < 2 or pos + seg_len > n:
            break
        if marker in _JPEG_SOF_MARKERS:
            if seg_len < 7 or pos + 7 > n:
                break
            height_px = int.from_bytes(raw_bytes[pos + 3 : pos + 5], "big")
            width_px = int.from_bytes(raw_bytes[pos + 5 : pos + 7], "big")
            components = raw_bytes[pos + 7] if seg_len >= 8 and pos + 8 <= n else 3
            channels = max(1, min(4, components))
            estimated_bytes = width_px * height_px * channels
            return width_px, height_px, estimated_bytes
        pos += seg_len

    raise ImageValidationError(
        "decode_failed",
        "JPEG header is missing valid Start-of-Frame dimensions.",
    )


def _extract_jpeg_exif_orientation(raw_bytes: bytes) -> int:
    """Read EXIF TIFF IFD0 Orientation tag (0x0112) from a JPEG APP1 segment, defaulting to 1."""
    n = len(raw_bytes)
    pos = 2  # Skip SOI (FF D8)
    while pos < n:
        while pos < n and raw_bytes[pos] != 0xFF:
            pos += 1
        while pos < n and raw_bytes[pos] == 0xFF:
            pos += 1
        if pos >= n:
            break
        marker = raw_bytes[pos]
        pos += 1

        if marker == 0x00 or (0xD0 <= marker <= 0xD8):
            continue
        if marker == 0xD9 or marker == 0xDA:  # EOI or SOS
            break
        if pos + 2 > n:
            break
        seg_len = int.from_bytes(raw_bytes[pos : pos + 2], "big")
        if seg_len < 2 or pos + seg_len > n:
            break

        if marker == 0xE1 and seg_len >= 16:  # APP1
            seg_data = raw_bytes[pos + 2 : pos + seg_len]
            if seg_data.startswith(b"Exif\x00\x00"):
                tiff = seg_data[6:]
                if len(tiff) >= 8:
                    endian_tag = tiff[:2]
                    if endian_tag == b"II":
                        endian = "little"
                    elif endian_tag == b"MM":
                        endian = "big"
                    else:
                        endian = ""
                    if endian:
                        magic = int.from_bytes(tiff[2:4], endian)
                        ifd0_offset = int.from_bytes(tiff[4:8], endian)
                        if magic == 42 and 8 <= ifd0_offset <= len(tiff) - 2:
                            entry_count = int.from_bytes(
                                tiff[ifd0_offset : ifd0_offset + 2], endian
                            )
                            entries_start = ifd0_offset + 2
                            for idx in range(entry_count):
                                entry_off = entries_start + idx * 12
                                if entry_off + 12 > len(tiff):
                                    break
                                tag = int.from_bytes(
                                    tiff[entry_off : entry_off + 2], endian
                                )
                                field_type = int.from_bytes(
                                    tiff[entry_off + 2 : entry_off + 4], endian
                                )
                                count = int.from_bytes(
                                    tiff[entry_off + 4 : entry_off + 8], endian
                                )
                                if tag == 0x0112 and field_type == 3 and count >= 1:
                                    val = int.from_bytes(
                                        tiff[entry_off + 8 : entry_off + 10], endian
                                    )
                                    return val if 1 <= val <= 8 else 1
        pos += seg_len
    return 1


def _apply_exif_orientation(image: np.ndarray, orientation: int) -> np.ndarray:
    """Apply canonical EXIF orientation (1..8) once to normalize decoded raster to upright view."""
    if orientation == 2:
        return cv2.flip(image, 1)
    if orientation == 3:
        return cv2.rotate(image, cv2.ROTATE_180)
    if orientation == 4:
        return cv2.flip(image, 0)
    if orientation == 5:
        return cv2.transpose(image)
    if orientation == 6:
        return cv2.rotate(image, cv2.ROTATE_90_CLOCKWISE)
    if orientation == 7:
        return cv2.rotate(cv2.flip(image, 1), cv2.ROTATE_90_COUNTERCLOCKWISE)
    if orientation == 8:
        return cv2.rotate(image, cv2.ROTATE_90_COUNTERCLOCKWISE)
    return image


def _validate_declared_dimensions(
    width_px: int,
    height_px: int,
    estimated_decoded_bytes: int,
    *,
    max_dimension_px: int,
    max_pixels: int,
    max_decoded_bytes: int,
) -> None:
    if width_px < 1 or height_px < 1:
        raise ImageValidationError(
            "invalid_dimensions",
            f"Image dimensions {width_px}x{height_px} px must be positive.",
        )
    if width_px > max_dimension_px or height_px > max_dimension_px:
        raise ImageValidationError(
            "decompression_bomb",
            f"Image dimensions {width_px}x{height_px} px exceed maximum side {max_dimension_px} px.",
        )
    if width_px * height_px > max_pixels:
        raise ImageValidationError(
            "decompression_bomb",
            f"Image pixel count {width_px * height_px} exceeds limit of {max_pixels} pixels.",
        )
    if estimated_decoded_bytes > max_decoded_bytes:
        raise ImageValidationError(
            "decompression_bomb",
            f"Estimated decoded image buffer ({estimated_decoded_bytes} bytes) exceeds limit of {max_decoded_bytes} bytes.",
        )


def _normalize_to_bgr(decoded: np.ndarray) -> tuple[np.ndarray, int]:
    """Convert decoded grayscale/BGRA/BGR arrays to uint8 3-channel BGR on white background."""
    if decoded.ndim == 2:
        return cv2.cvtColor(decoded, cv2.COLOR_GRAY2BGR), 1

    if decoded.ndim != 3:
        raise ImageValidationError(
            "decode_failed",
            f"Unsupported image array dimensions: {decoded.ndim}.",
        )

    channels = int(decoded.shape[2])
    if channels == 3:
        return decoded, 3

    if channels == 4:
        # Composite BGRA onto white so transparent-background CAD exports keep dark strokes visible.
        bgr = decoded[:, :, :3].astype(np.float32)
        alpha = decoded[:, :, 3:4].astype(np.float32) / 255.0
        composited = bgr * alpha + 255.0 * (1.0 - alpha)
        return np.clip(np.rint(composited), 0, 255).astype(np.uint8), 4

    if channels == 2:
        gray = decoded[:, :, 0:1].astype(np.float32)
        alpha = decoded[:, :, 1:2].astype(np.float32) / 255.0
        composited_gray = np.clip(
            np.rint(gray * alpha + 255.0 * (1.0 - alpha)), 0, 255
        ).astype(np.uint8)
        return cv2.cvtColor(composited_gray[:, :, 0], cv2.COLOR_GRAY2BGR), 2

    raise ImageValidationError(
        "decode_failed",
        f"Unsupported channel count: {channels}.",
    )


def load_and_validate_image(
    raw_bytes: bytes,
    *,
    filename: str = "drawing.png",
    declared_mime: str | None = None,
    max_bytes: int = DEFAULT_MAX_IMAGE_BYTES,
    max_dimension_px: int = MAX_IMAGE_DIMENSION_PX,
    max_pixels: int = MAX_IMAGE_PIXELS,
    max_decoded_bytes: int = MAX_DECODED_BYTES,
) -> LoadedImage:
    """Validate file size, signature, MIME type, header dimensions, and decode PNG/JPG safely."""
    if not raw_bytes:
        raise ImageValidationError("empty_file", "Uploaded image is empty.")

    byte_size = len(raw_bytes)
    if byte_size > max_bytes:
        raise ImageValidationError(
            "file_too_large",
            f"Image size {byte_size} bytes exceeds limit of {max_bytes} bytes.",
        )

    safe_name = sanitize_filename(filename)
    detected_format = detect_image_format(raw_bytes)

    if declared_mime is not None:
        normalized_mime = declared_mime.split(";")[0].strip().lower()
        expected_format = _ALLOWED_MIME_TO_FORMAT.get(normalized_mime)
        if expected_format is None:
            raise ImageValidationError(
                "unsupported_mime_type",
                f"Unsupported MIME type '{declared_mime}'. Only PNG and JPEG are allowed.",
            )
        if expected_format != detected_format:
            raise ImageValidationError(
                "mime_mismatch",
                f"Declared MIME type '{normalized_mime}' does not match detected format '{detected_format}'.",
            )

    # Pre-decode header inspection prevents decompression bombs before allocating pixel memory.
    if detected_format == "png":
        hdr_w, hdr_h, est_bytes = _inspect_png_header(raw_bytes)
    else:
        hdr_w, hdr_h, est_bytes = _inspect_jpeg_header(raw_bytes)

    _validate_declared_dimensions(
        hdr_w,
        hdr_h,
        est_bytes,
        max_dimension_px=max_dimension_px,
        max_pixels=max_pixels,
        max_decoded_bytes=max_decoded_bytes,
    )

    buffer = np.frombuffer(raw_bytes, dtype=np.uint8)
    # Disable OpenCV's automatic JPEG EXIF rotation so we normalize explicitly once below
    # while preserving grayscale channel count and PNG alpha/16-bit decoding.
    decode_flags = (
        cv2.IMREAD_UNCHANGED | cv2.IMREAD_IGNORE_ORIENTATION
        if detected_format == "jpeg"
        else cv2.IMREAD_UNCHANGED
    )
    decoded = cv2.imdecode(buffer, decode_flags)
    if decoded is None or decoded.size == 0:
        raise ImageValidationError(
            "decode_failed",
            "OpenCV failed to decode the image bytes.",
        )

    exif_orientation = 1
    if detected_format == "jpeg":
        exif_orientation = _extract_jpeg_exif_orientation(raw_bytes)
        if exif_orientation != 1:
            decoded = _apply_exif_orientation(decoded, exif_orientation)

    height_px, width_px = int(decoded.shape[0]), int(decoded.shape[1])
    _validate_declared_dimensions(
        width_px,
        height_px,
        int(decoded.nbytes),
        max_dimension_px=max_dimension_px,
        max_pixels=max_pixels,
        max_decoded_bytes=max_decoded_bytes,
    )

    if decoded.dtype == np.uint16:
        decoded = (decoded / 257.0).astype(np.uint8)
    elif decoded.dtype != np.uint8:
        decoded = np.clip(decoded, 0, 255).astype(np.uint8)

    image_bgr, original_channels = _normalize_to_bgr(decoded)
    return LoadedImage(
        image_bgr=image_bgr,
        width_px=width_px,
        height_px=height_px,
        original_channels=original_channels,
        detected_format=detected_format,
        safe_filename=safe_name,
        byte_size=byte_size,
        exif_orientation=exif_orientation,
    )
