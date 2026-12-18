"""Colour-matrix labels (NH-C1): drawing, keys, and making a run of them."""
import io

import numpy as np
import pytest

import cdp_engine
import codes
import config
import matrix_code
import matrix_keys
import matrix_label
from matrix_core import BLUE, GREEN, RED


def _grids():
    return matrix_code.encode_grids(123456, 1, bytes(range(32)))


def test_layout_is_the_classic_layout():
    # The reader and the pattern alignment share one geometry with classic labels.
    assert matrix_label.TOP_RECT == (cdp_engine._top_dm_x, cdp_engine._top_dm_y, cdp_engine._top_dm_w, cdp_engine._top_dm_h)
    assert matrix_label.PATTERN_RECT == (cdp_engine._pat_x, cdp_engine._pat_y, cdp_engine._pat_w, cdp_engine._pat_h)
    assert matrix_label.RIGHT_RECT == (cdp_engine._right_x, cdp_engine._right_y, cdp_engine._right_w, cdp_engine._right_h)


def test_inks_are_solids_and_the_border_is_black_only():
    assert matrix_label.CMYK["K"] == (0, 0, 0, 1)
    for ink in "RGB":
        cmyk = matrix_label.CMYK[ink]
        assert cmyk[3] == 0 and sorted(cmyk[:3]) == [0, 1, 1]     # two full inks, no black, no tints


def test_rendered_block_shows_border_cells_and_the_turned_right_grid():
    m1, m2 = _grids()
    pattern = np.full((504, 504, 3), 128, dtype=np.uint8)
    img = matrix_label.render_auth_block(m1, m2, pattern, margin_px=10)
    mp, off = matrix_label.MODULE_PX, 10

    def at(x, y):
        return tuple(int(v) for v in img[off + y + mp // 2, off + x + mp // 2])

    srgb = {RED: matrix_label.SRGB["R"], GREEN: matrix_label.SRGB["G"], BLUE: matrix_label.SRGB["B"]}
    assert at(0, 0) == matrix_label.SRGB["K"] and at(17 * mp, 7 * mp) == matrix_label.SRGB["K"]
    for r in range(6):
        for c in range(16):
            assert at((c + 1) * mp, (r + 1) * mp) == srgb[m1[r][c]]
    # The right grid is turned 90 degrees clockwise: upright module (r, c) sits at row c, column 7 - r.
    rx, ry = matrix_label.RIGHT_RECT[:2]
    for r in range(6):
        for c in range(16):
            assert at(rx + (7 - (r + 1)) * mp, ry + (c + 1) * mp) == srgb[m2[r][c]]
    assert img[0, 0].tolist() == [255, 255, 255]                 # the margin is paper white
    assert img[off + 300, off + 100].tolist() == [128, 128, 128]  # the pattern sits in its place


def test_pdf_drawing_uses_cmyk_solids():
    from reportlab.pdfgen import canvas
    import artwork
    import cv2
    import tempfile, os
    m1, m2 = _grids()
    png = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    png.close()
    cv2.imwrite(png.name, np.zeros((8, 8, 3), dtype=np.uint8))
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pageCompression=0)
    artwork.draw_matrix_code(c, (m1, m2), png.name, 10, 10, 7.5)
    c.save()
    os.remove(png.name)
    data = buf.getvalue()
    for ink in "KRGB":
        cmyk = " ".join(str(int(v)) for v in matrix_label.CMYK[ink])
        assert f"{cmyk} k".encode() in data


def test_keys_come_from_config(db):
    assert matrix_keys.configured() and matrix_keys.current_version() == 1
    assert matrix_keys.key(1) and matrix_keys.key(2) is None
    config.MATRIX_KEYS = ""
    assert not matrix_keys.configured() and matrix_keys.key(1) is None
    with pytest.raises(RuntimeError):
        matrix_keys.current_version()


def test_only_platform_staff_can_make_a_colour_matrix_run(world, db):
    brand = world.brand()
    cfg = world.artwork(brand)
    admin = world.account("brand_admin", brand_id=brand)
    refused = world.job(admin, cfg, quantity=3, label_format="NH-C1")
    assert refused.status_code == 403

    staff = world.account("godmode")
    made = world.job(staff, cfg, brand_id=brand, quantity=3, label_format="NH-C1")
    assert made.status_code == 200, made.text
    rows = list(db.patterns.find({"print_job_id": made.json()["id"]}))
    assert len(rows) == 3
    for row in rows:
        assert row["label_format"] == "NH-C1" and row["matrix_key_version"] == 1
        assert "seed" not in row                                  # the label ID is stored encrypted, as ever
        seed = matrix_keys.seed_for(codes.seed_of(row), 1)
        assert codes.matrix_seed_matches(row, seed)
        assert not codes.matrix_seed_matches(row, bytes(32))

    classic = world.job(admin, cfg, quantity=2, serial_start=100)
    assert classic.status_code == 200
    assert all("label_format" not in r for r in db.patterns.find({"print_job_id": classic.json()["id"]}))


def test_no_matrix_run_without_keys(world, db):
    brand = world.brand()
    cfg = world.artwork(brand)
    config.MATRIX_KEYS = ""
    staff = world.account("godmode")
    assert world.job(staff, cfg, brand_id=brand, quantity=2, label_format="NH-C1").status_code == 503


def test_a_colour_matrix_run_prints(world, db):
    brand = world.brand()
    cfg = world.artwork(brand)
    staff = world.account("godmode")
    job = world.job(staff, cfg, brand_id=brand, quantity=3, label_format="NH-C1").json()
    response = world.client.get(f"/api/brand/print-jobs/{job['id']}/files/0", headers=staff, params={"brand_id": brand})
    assert response.status_code == 200, response.text


def test_old_single_label_designs_refuse_a_colour_matrix_label(world, db):
    brand = world.brand()
    cfg = world.artwork(brand)
    staff = world.account("godmode")
    job = world.job(staff, cfg, brand_id=brand, quantity=1, label_format="NH-C1").json()
    pid = db.patterns.find_one({"print_job_id": job["id"]})["id"]
    assert world.client.get(f"/api/patterns/{pid}/label-png", headers=staff).status_code == 409
    assert world.client.get(f"/api/patterns/{pid}/label-pdf", headers=staff, params={"size_mm": 7.5}).status_code == 409
