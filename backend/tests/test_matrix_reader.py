"""Reading colour-matrix grids from photos (synthetic bench, research stage 0).

Every photo here is made by rendering a label and degrading it: perspective, rotation, blur,
noise, colour cast, JPEG. Real prints and phones are a separate, later test."""
import cv2
import numpy as np
import pytest

import matrix_code
import matrix_label
import matrix_reader
from matrix_code import MatrixReadError

KEY = bytes(range(32))


def _lookup(version):
    return KEY if version == 1 else None


def _label(label_id, seed=0):
    rng = np.random.default_rng(seed)
    m1, m2 = matrix_code.encode_grids(label_id, 1, KEY)
    pattern = np.kron(rng.integers(0, 256, (63, 63, 3)), np.ones((8, 8, 1))).astype(np.uint8)
    rgb = matrix_label.render_auth_block(m1, m2, pattern, margin_px=60)
    return cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)


def _photo(img, *, size=900, module_px=7.0, angle=0.0, persp=0.0, blur=0.0, noise=0.0,
           cast=(1.0, 1.0, 1.0), jpeg=None, seed=0):
    rng = np.random.default_rng(seed)
    h = img.shape[0]
    side = h * module_px / matrix_label.MODULE_PX
    corners = np.array([[-1, -1], [1, -1], [1, 1], [-1, 1]], float) * side / 2
    corners += rng.uniform(-persp, persp, corners.shape) * side
    a = np.deg2rad(angle)
    rot = np.array([[np.cos(a), -np.sin(a)], [np.sin(a), np.cos(a)]])
    dst = (corners @ rot.T + size / 2).astype(np.float32)
    src = np.float32([[0, 0], [h, 0], [h, h], [0, h]])
    out = cv2.warpPerspective(img, cv2.getPerspectiveTransform(src, dst), (size, size),
                              flags=cv2.INTER_AREA, borderValue=(235, 235, 235))
    if blur:
        out = cv2.GaussianBlur(out, (0, 0), blur)
    out = out.astype(np.float32) * np.array(cast, np.float32)
    if noise:
        out += rng.normal(0, noise, out.shape)
    out = np.clip(out, 0, 255).astype(np.uint8)
    if jpeg:
        out = cv2.imdecode(cv2.imencode(".jpg", out, [cv2.IMWRITE_JPEG_QUALITY, jpeg])[1], cv2.IMREAD_COLOR)
    return out


def _decode(photo):
    read = matrix_reader.read_grids(photo)
    return read, matrix_code.decode_grids(read.m1, read.m2, _lookup, read.weak)


def test_a_clean_render_reads_every_cell():
    m1, m2 = matrix_code.encode_grids(424242, 1, KEY)
    read, decoded = _decode(_label(424242))
    assert decoded.label_id == 424242
    assert read.m1 == [list(r) for r in m1] and read.m2 == [list(r) for r in m2]
    assert not read.weak and read.unread == 0 and read.pilot_mismatch == 0
    assert decoded.cells_wrong == 0 and decoded.corrected == 0


@pytest.mark.parametrize("angle", [0, 30, 90, 135, 180, 225, 270, 315])
def test_any_turn_of_the_label_reads(angle):
    lid = 1000 + angle
    _, decoded = _decode(_photo(_label(lid), angle=angle, persp=0.06, blur=0.8, noise=3, jpeg=85, seed=angle))
    assert decoded.label_id == lid


def test_the_corners_are_found_in_label_order():
    photo = _photo(_label(77), angle=90, module_px=8)
    read = matrix_reader.read_grids(photo)
    assert read.corner_error < 0.3
    # Turned a quarter clockwise, the label's top-left corner lands at the photo's top right.
    tl = read.top_quad[0]
    assert tl[0] > 450 and tl[1] < 450
    # The homography puts the pattern's centre where the pattern is.
    px, py, pw, ph = matrix_label.PATTERN_RECT
    centre = cv2.perspectiveTransform(np.float32([[[px + pw / 2, py + ph / 2]]]), read.homography)[0, 0]
    assert np.hypot(*(centre - 450)) < 0.15 * (450 - 0)


@pytest.mark.parametrize("cast", [(0.70, 0.92, 1.15), (1.10, 1.0, 0.80), (0.6, 0.6, 0.6)])
def test_tinted_or_dim_light_still_reads(cast):
    # (B, G, R) gains: warm indoor light, a cool cast, and a dim exposure.
    _, decoded = _decode(_photo(_label(555), module_px=6, angle=12, cast=cast, noise=3, jpeg=85))
    assert decoded.label_id == 555


def test_small_blurry_compressed_cells_are_repaired():
    _, decoded = _decode(_photo(_label(9876543), module_px=4, angle=40, blur=1.0, noise=3, jpeg=75, seed=5))
    assert decoded.label_id == 9876543


def test_glare_leaves_cells_unread_and_error_correction_fills_them():
    photo = _photo(_label(31337), module_px=8, angle=5)
    read0 = matrix_reader.read_grids(photo)
    q = read0.top_quad
    centre = tuple(int(v) for v in q.mean(axis=0) + (q[1] - q[0]) * 0.2)
    cv2.ellipse(photo, centre, (22, 12), 0, 0, 360, (252, 252, 252), -1)
    read, decoded = _decode(photo)
    assert read.unread > 0
    assert decoded.label_id == 31337


def test_a_large_photo_is_located_on_a_smaller_copy():
    _, decoded = _decode(_photo(_label(2024), size=3000, module_px=24, angle=-20, blur=1.5, jpeg=90))
    assert decoded.label_id == 2024


def test_a_black_and_white_copy_reports_missing_colour():
    photo = _photo(_label(11), module_px=8, angle=10)
    grey = cv2.cvtColor(cv2.cvtColor(photo, cv2.COLOR_BGR2GRAY), cv2.COLOR_GRAY2BGR)
    with pytest.raises(MatrixReadError) as exc:
        matrix_reader.read_grids(grey)
    assert exc.value.reason == "colour_missing"
    # What was measured comes with the error, so the server can tell a colourless print from a poor photo.
    assert exc.value.info["chroma_separation"] < matrix_reader.MIN_CHROMA_SEPARATION
    assert exc.value.info["px_per_cell"] > 0


def test_the_border_edge_tells_a_blurred_photo_from_one_in_focus():
    # Measured without colour or decoding: a faded print in focus reads as sharp as a good one.
    sharp = matrix_reader.read_grids(_photo(_label(9), module_px=14, blur=2.0)).stats["border_edge"]
    faded = matrix_reader.read_grids(_photo(_dull_print(_label(9)), module_px=14, blur=2.0)).stats["border_edge"]
    assert sharp < 0.6 and abs(faded - sharp) < 0.1
    try:
        blurred = matrix_reader.read_grids(_photo(_label(9), module_px=14, blur=6.0)).stats["border_edge"]
    except MatrixReadError as exc:
        blurred = exc.info["border_edge"]
    assert blurred > 0.8

def test_a_classic_style_code_is_not_taken_for_a_colour_grid():
    # Black/white blocks with an alternating clock edge, as a Data Matrix has: the classic reader's job.
    img = _label(12)
    rng = np.random.default_rng(3)
    m = matrix_label.MODULE_PX
    for x, y, ink in matrix_label.modules(*matrix_code.encode_grids(12, 1, KEY)):
        img[60 + y:60 + y + m, 60 + x:60 + x + m] = (255, 255, 255) if ink != "K" and rng.integers(0, 2) else (0, 0, 0)
    for x0, y0, w, h in (matrix_label.TOP_RECT, matrix_label.RIGHT_RECT):
        for k in range(1, max(w, h) // m, 2):          # clock edge along the top and right sides
            if w > h:
                img[60 + y0:60 + y0 + m, 60 + x0 + k * m:60 + x0 + (k + 1) * m] = 255
            else:
                img[60 + y0 + k * m:60 + y0 + (k + 1) * m, 60 + x0 + w - m:60 + x0 + w] = 255
    with pytest.raises(MatrixReadError) as exc:
        matrix_reader.read_grids(_photo(img, module_px=8))
    assert exc.value.reason == "not_found"


def _dull_print(img, *, black=110.0, fade=0.8):
    """What an office printer and a phone made of real labels: colours faded toward grey (halftone
    dots on paper) and black lifted to under half the paper's brightness."""
    out = img.astype(np.float32)
    grey = out.mean(axis=2, keepdims=True)
    out = grey + (1.0 - fade) * (out - grey)
    out = black + out * (1.0 - black / 255.0)
    return np.clip(out, 0, 255).astype(np.uint8)


def test_a_dull_print_with_grey_black_still_reads():
    # Measured on real photos: the black border at 44-51% of the paper, pilot colours 0.06-0.14 apart.
    lid = 8080
    photo = _photo(_dull_print(_label(lid)), module_px=12, angle=8, persp=0.03, noise=4, jpeg=88)
    read, decoded = _decode(photo)
    assert decoded.label_id == lid
    assert read.chroma_separation < matrix_reader.LOW_CHROMA_SEPARATION


@pytest.mark.parametrize("fade", [0.88, 0.94])
def test_faint_colour_is_never_called_a_copy(fade):
    # A genuine but very faint print either still decodes or asks for another photo. It is never
    # reported as a colourless copy, and never handed to the classic Data Matrix reader.
    photo = _photo(_dull_print(_label(4040), fade=fade), module_px=12, angle=-6, noise=3, jpeg=88)
    try:
        read = matrix_reader.read_grids(photo)
    except MatrixReadError as exc:
        assert exc.reason == "grids_unreadable"
    else:
        assert read.chroma_separation >= matrix_reader.MIN_CHROMA_SEPARATION


def test_a_colour_pair_that_cannot_be_read_asks_for_a_retake(monkeypatch):
    # The real failure: both grids found in the label's layout, all red/green/blue ink, but a border
    # that doesn't pass. That is a retake, never "no label here" (which sent it to the classic reader).
    monkeypatch.setattr(matrix_reader, "BORDER_PASS", 1.01)
    with pytest.raises(MatrixReadError) as exc:
        matrix_reader.read_grids(_photo(_label(6060), module_px=8, angle=15))
    assert exc.value.reason == "grids_unreadable"


def test_a_classic_code_printed_in_many_dark_hues_is_left_alone():
    # Classic labels colour each dark Data Matrix module with its own dark hue. About half the modules
    # are bare paper and two edges are clocks, so the classic reader keeps them.
    img = _label(13)
    rng = np.random.default_rng(4)
    m = matrix_label.MODULE_PX
    hues = [(110, 20, 20), (20, 100, 20), (20, 20, 120), (90, 20, 100), (20, 90, 90)]
    for x, y, ink in matrix_label.modules(*matrix_code.encode_grids(13, 1, KEY)):
        paper = ink != "K" and rng.integers(0, 2)
        img[60 + y:60 + y + m, 60 + x:60 + x + m] = (255, 255, 255) if paper else hues[int(rng.integers(0, 5))]
    for x0, y0, w, h in (matrix_label.TOP_RECT, matrix_label.RIGHT_RECT):
        for k in range(1, max(w, h) // m, 2):
            if w > h:
                img[60 + y0:60 + y0 + m, 60 + x0 + k * m:60 + x0 + (k + 1) * m] = 255
            else:
                img[60 + y0 + k * m:60 + y0 + (k + 1) * m, 60 + x0 + w - m:60 + x0 + w] = 255
    with pytest.raises(MatrixReadError) as exc:
        matrix_reader.read_grids(_photo(img, module_px=8))
    assert exc.value.reason == "not_found"


def test_no_label_is_not_found():
    for img in (np.full((600, 600, 3), 230, np.uint8),
                np.random.default_rng(0).integers(0, 256, (600, 600, 3), dtype=np.uint8)):
        with pytest.raises(MatrixReadError) as exc:
            matrix_reader.read_grids(img)
        assert exc.value.reason == "not_found"
    with pytest.raises(MatrixReadError):
        matrix_reader.read_grids(np.zeros((50, 50), np.uint8))


def test_the_photo_is_not_changed():
    photo = _photo(_label(99), module_px=7, angle=20)
    before = photo.copy()
    matrix_reader.read_grids(photo)
    assert np.array_equal(photo, before)


def test_bench_error_rates_stay_low():
    """A small bench: 24 random labels at 5 px per module with typical phone damage. Every label must
    decode to its own ID (no wrong IDs ever) and raw cell error stays small."""
    rng = np.random.default_rng(42)
    wrong_cells = total = 0
    for i in range(24):
        lid = int(rng.integers(0, 2 ** 31))
        photo = _photo(_label(lid, seed=i), module_px=5, angle=float(rng.uniform(0, 360)), persp=0.06,
                       blur=float(rng.uniform(0.5, 1.2)), noise=4, jpeg=int(rng.integers(70, 95)),
                       cast=tuple(rng.uniform(0.8, 1.15, 3)), seed=i)
        _, decoded = _decode(photo)
        assert decoded.label_id == lid
        wrong_cells += decoded.cells_wrong
        total += 2 * len(matrix_code.DATA_CELLS)
    assert wrong_cells / total < 0.02
