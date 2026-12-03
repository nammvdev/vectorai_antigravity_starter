import cv2
import numpy as np
import pytest

from app.detection_pipeline import run_detection_pipeline
from app.image_loader import load_and_validate_image
from app.line_detector import detect_lines
from app.preprocessing import PreprocessingConfig, preprocess_image


def _fg_component_count(binary_fg: np.ndarray) -> int:
    num_labels, _ = cv2.connectedComponents(binary_fg, connectivity=8)
    return max(0, int(num_labels) - 1)


def _encode_to_loaded(img_bgr: np.ndarray):
    ok, buf = cv2.imencode(".png", img_bgr)
    assert ok
    return load_and_validate_image(buf.tobytes(), filename="synthetic.png", declared_mime="image/png")


@pytest.mark.parametrize(
    "case",
    ["h_1px", "v_1px", "diag_1px", "arc_1px", "h_2px", "h_3px"],
)
def test_stroke_preservation_across_orientations_and_thickness(case: str) -> None:
    canvas = np.full((220, 320, 3), 255, dtype=np.uint8)
    if case == "h_1px":
        cv2.line(canvas, (40, 100), (280, 100), (0, 0, 0), 1)
    elif case == "v_1px":
        cv2.line(canvas, (150, 20), (150, 200), (0, 0, 0), 1)
    elif case == "diag_1px":
        cv2.line(canvas, (50, 40), (210, 200), (0, 0, 0), 1)
    elif case == "arc_1px":
        cv2.ellipse(canvas, (160, 160), (90, 90), 0.0, 200.0, 340.0, (0, 0, 0), 1)
    elif case == "h_2px":
        cv2.line(canvas, (40, 100), (280, 100), (0, 0, 0), 2)
    else:
        cv2.line(canvas, (40, 100), (280, 100), (0, 0, 0), 3)

    expected_fg = np.any(canvas < 128, axis=2)
    input_pixels = int(np.count_nonzero(expected_fg))

    # Default PreprocessingConfig must preserve 100% of thin and thick strokes in binary_fg.
    result = preprocess_image(canvas)
    out_fg = result.binary_fg > 0
    output_pixels = int(np.count_nonzero(out_fg))
    false_fg_pixels = int(np.count_nonzero(out_fg & ~expected_fg))
    missed_pixels = int(np.count_nonzero(expected_fg & ~out_fg))

    assert output_pixels == input_pixels
    assert false_fg_pixels == 0
    assert missed_pixels == 0
    assert _fg_component_count(result.binary_fg) == 1
    assert _fg_component_count(result.deskewed_binary_fg) >= 1
    assert int(np.count_nonzero(result.deskewed_binary_fg)) >= int(0.95 * input_pixels)

    if case != "arc_1px":
        pre_deskew_lines = detect_lines(result.binary_fg)
        assert len(pre_deskew_lines) == 1
        assert pre_deskew_lines[0].support_ratio >= 0.95

        deskewed_lines = detect_lines(result.deskewed_binary_fg)
        assert any(
            ln.length_px >= 175.0 and ln.support_ratio >= 0.95
            for ln in deskewed_lines
        )

        no_deskew_loaded = _encode_to_loaded(canvas)
        pipeline_res = run_detection_pipeline(
            no_deskew_loaded,
            preprocessing_config=PreprocessingConfig(enable_deskew=False),
        )
        assert len(pipeline_res.ir_document["entities"]) == 1


def test_contrast_with_legacy_median_blur_which_erases_1px_strokes() -> None:
    canvas = np.full((160, 240, 3), 255, dtype=np.uint8)
    cv2.line(canvas, (30, 80), (210, 80), (0, 0, 0), 1)

    legacy = preprocess_image(canvas, PreprocessingConfig(denoise_method="median"))
    preserved = preprocess_image(canvas)

    assert int(np.count_nonzero(legacy.deskewed_binary_fg)) == 0
    assert int(np.count_nonzero(preserved.deskewed_binary_fg)) == 181


def test_noise_handling_removes_isolated_specks_and_preserves_adjacent_and_parallel_lines() -> None:
    # 1. Isolated salt-and-pepper pixels + 2x2 noise clusters around a 1-px horizontal line.
    canvas = np.full((220, 320, 3), 255, dtype=np.uint8)
    cv2.line(canvas, (40, 110), (280, 110), (0, 0, 0), 1)
    true_line_mask = canvas[:, :, 0] == 0

    # Add 25 isolated 1x1 pixels and 10 isolated 2x2 clusters at >= 6px away from the line.
    noise_positions = [(20 + i * 10, 30 + (i % 5) * 12) for i in range(25)]
    for nx, ny in noise_positions:
        canvas[ny, nx] = 0
    cluster_positions = [(30 + i * 25, 160 + (i % 2) * 20) for i in range(10)]
    for cx, cy in cluster_positions:
        canvas[cy : cy + 2, cx : cx + 2] = 0
    # Add one 1x1 noise pixel touching (8-adjacent to) the 1-px line; must NOT break line.
    canvas[109, 120] = 0

    result = preprocess_image(canvas)
    out_fg = result.deskewed_binary_fg > 0

    assert result.despeckled_components_removed == 35
    assert _fg_component_count(result.deskewed_binary_fg) == 1
    assert int(np.count_nonzero(out_fg & true_line_mask)) == int(np.count_nonzero(true_line_mask))
    # Only the 1 connected pixel at (120, 109) remains outside the strict 1-px line mask.
    false_fg = int(np.count_nonzero(out_fg & ~true_line_mask))
    assert false_fg == 1

    lines = detect_lines(result.deskewed_binary_fg)
    assert len(lines) == 1

    # 2. Two nearby parallel 1-px lines spaced 4 px apart remain distinct in preprocessing (2 components);
    # spaced 6 px apart (> LineDetectionConfig.merge_perp_distance_px=4.5) also remain 2 detected lines.
    parallel_4px = np.full((180, 260, 3), 255, dtype=np.uint8)
    cv2.line(parallel_4px, (30, 80), (230, 80), (0, 0, 0), 1)
    cv2.line(parallel_4px, (30, 84), (230, 84), (0, 0, 0), 1)
    par4_res = preprocess_image(parallel_4px)
    assert _fg_component_count(par4_res.binary_fg) == 2
    assert _fg_component_count(par4_res.deskewed_binary_fg) == 2

    parallel_6px = np.full((180, 260, 3), 255, dtype=np.uint8)
    cv2.line(parallel_6px, (30, 80), (230, 80), (0, 0, 0), 1)
    cv2.line(parallel_6px, (30, 86), (230, 86), (0, 0, 0), 1)
    par6_res = preprocess_image(parallel_6px)
    assert _fg_component_count(par6_res.deskewed_binary_fg) == 2
    par_lines = detect_lines(par6_res.deskewed_binary_fg)
    assert len(par_lines) == 2


def test_thresholding_clean_gray_uneven_illumination_and_low_contrast() -> None:
    # A. Clean white background (Otsu)
    white = np.full((140, 240, 3), 255, dtype=np.uint8)
    cv2.line(white, (20, 70), (220, 70), (0, 0, 0), 1)
    white_res = preprocess_image(white, PreprocessingConfig(threshold_method="otsu"))
    assert int(np.count_nonzero(white_res.deskewed_binary_fg)) == 201
    assert _fg_component_count(white_res.deskewed_binary_fg) == 1

    # B. Uniform gray background (bg=170, stroke=40)
    gray = np.full((140, 240, 3), 170, dtype=np.uint8)
    cv2.line(gray, (20, 70), (220, 70), (40, 40, 40), 1)
    gray_res = preprocess_image(gray, PreprocessingConfig(threshold_method="otsu"))
    assert int(np.count_nonzero(gray_res.deskewed_binary_fg)) == 201
    assert _fg_component_count(gray_res.deskewed_binary_fg) == 1

    # C. Uneven illumination gradient (245 on left -> 75 on right) with stroke delta = 45.
    w, h = 320, 160
    xs = np.linspace(245, 75, w, dtype=np.float32)
    bg_grad = np.tile(xs, (h, 1))
    uneven = np.repeat(bg_grad[:, :, None], 3, axis=2).astype(np.uint8)
    for x in range(20, 301):
        val = int(max(0, bg_grad[80, x] - 45))
        uneven[79:81, x] = val

    # Global Otsu turns the shaded right side into false foreground; adaptive & bg-norm recover cleanly.
    otsu_uneven = preprocess_image(uneven, PreprocessingConfig(threshold_method="otsu"))
    otsu_false = int(np.count_nonzero(otsu_uneven.deskewed_binary_fg[:60, :]))
    assert otsu_false > 5000

    adaptive_res = preprocess_image(
        uneven,
        PreprocessingConfig(
            denoise_method="none",
            threshold_method="adaptive_gaussian",
            adaptive_block_size=31,
            adaptive_c=10,
        ),
    )
    assert int(np.count_nonzero(adaptive_res.deskewed_binary_fg[:60, :])) == 0
    assert _fg_component_count(adaptive_res.deskewed_binary_fg) == 1
    assert len(detect_lines(adaptive_res.deskewed_binary_fg)) == 1

    bg_norm_res = preprocess_image(
        uneven,
        PreprocessingConfig(
            denoise_method="none",
            enable_background_normalization=True,
            background_kernel_size=31,
            threshold_method="otsu",
        ),
    )
    assert int(np.count_nonzero(bg_norm_res.deskewed_binary_fg[:60, :])) == 0
    assert _fg_component_count(bg_norm_res.deskewed_binary_fg) == 1
    assert len(detect_lines(bg_norm_res.deskewed_binary_fg)) == 1

    # D. Low-contrast architectural stroke (bg=230, stroke=195, delta=35)
    faint = np.full((140, 260, 3), 230, dtype=np.uint8)
    cv2.line(faint, (30, 70), (230, 70), (195, 195, 195), 1)
    faint_res = preprocess_image(
        faint,
        PreprocessingConfig(
            denoise_method="none",
            threshold_method="adaptive_gaussian",
            adaptive_block_size=31,
            adaptive_c=8,
        ),
    )
    assert int(np.count_nonzero(faint_res.deskewed_binary_fg)) == 201
    assert _fg_component_count(faint_res.deskewed_binary_fg) == 1
    assert len(detect_lines(faint_res.deskewed_binary_fg)) == 1
