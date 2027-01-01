"""The small QR printed in the corner between a colour label's two grids."""
import io

import numpy as np
import pytest

import artwork
import config
import matrix_label

PAGE = [{"width_mm": 100.0, "height_mm": 80.0}]
BASE = {"page": 0, "x_mm": 30.0, "y_mm": 30.0, "size_mm": 7.5, "rotation": 0, "white_backing": True, "seam": None}
CORNER = {**BASE, "qr": {"joined": "corner"}}


class Recorder:
    """A stand-in canvas that keeps the rectangles drawn on it, with their ink."""

    def __init__(self):
        self.rects, self.ink = [], None

    def setFillColorCMYK(self, *cmyk):
        self.ink = cmyk

    def rect(self, x, y, w, h, stroke=0, fill=1):
        self.rects.append((x, y, w, h, self.ink))


def _drawn(size_mm=7.5):
    c = Recorder()
    artwork.draw_corner_qr(c, 0.0, 0.0, size_mm)
    unit = artwork.mm
    return [(x / unit, y / unit, w / unit, h / unit, ink) for x, y, w, h, ink in c.rects]


@pytest.mark.parametrize("size_mm", [7.5, 15.0])
def test_the_printed_modules_read_as_the_short_link(size_mm):
    import cv2
    import zxingcpp
    rects = _drawn(size_mm)
    white, dark = rects[0], rects[1:]
    assert white[4] == (0, 0, 0, 0) and all(r[4] == (0, 0, 0, 1) for r in dark)
    px = 24 * 25 / white[2]                                              # about 25 pixels a module
    image = np.full((int(white[3] * px) + 200, int(white[2] * px) + 200), 255, np.uint8)
    for x, y, w, h, _ in dark:
        x0, y0 = 100 + (x - white[0]) * px, 100 + (white[1] + white[3] - y - h) * px
        cv2.rectangle(image, (round(x0), round(y0)), (round(x0 + w * px) - 1, round(y0 + h * px) - 1), 0, -1)
    assert [r.text for r in zxingcpp.read_barcodes(image)] == [config.SHORT_LINK] == ["HTTPS://TSCN.IN/S"]


def test_its_ink_is_4_5_mm_and_keeps_the_white_the_grids_need():
    _, *dark = _drawn()
    left, right = min(r[0] for r in dark), max(r[0] + r[2] for r in dark)
    low, high = min(r[1] for r in dark), max(r[1] + r[3] for r in dark)
    assert right - left == pytest.approx(4.5, abs=1e-6) and high - low == pytest.approx(4.5, abs=1e-6)
    px = 7.5 / matrix_label.PATTERN_PX
    block = 7.5 * artwork.BLOCK_PER_PATTERN
    top_grid_right = (matrix_label.TOP_RECT[0] + matrix_label.TOP_RECT[2]) * px
    right_grid_top = block - matrix_label.RIGHT_RECT[1] * px              # from the bottom, as the canvas counts
    quiet = matrix_label.QUIET_PX * px
    assert left - top_grid_right == pytest.approx(quiet, abs=1e-6)
    assert low - right_grid_top == pytest.approx(quiet, abs=1e-6)


def test_it_turns_with_the_code_and_stays_on_the_same_corner():
    foot = artwork.footprint_mm(7.5)
    at = {turn: artwork.corner_qr({**CORNER, "rotation": turn}) for turn in artwork.ROTATIONS}
    side = at[0]["size_mm"]
    assert side == pytest.approx(4.5 * 23 / 21, abs=1e-3)
    over = 30.0 - at[0]["y_mm"]                                          # how far it reaches past the code's square
    assert 0.3 < over < 0.45
    far = 30.0 + foot + over - side
    want = {0: (far, 30.0 - over), 90: (far, far), 180: (30.0 - over, far), 270: (30.0 - over, 30.0 - over)}
    for turn, (x, y) in want.items():
        assert at[turn]["x_mm"] == pytest.approx(x, abs=2e-3) and at[turn]["y_mm"] == pytest.approx(y, abs=2e-3), turn


def test_it_is_validated_where_it_lands():
    assert artwork.validate_placement(CORNER, PAGE) is None
    assert "corner reaches just past" in artwork.validate_placement({**CORNER, "y_mm": 0.0}, PAGE)
    assert artwork.validate_placement({**CORNER, "y_mm": 0.0, "rotation": 90}, PAGE) is None      # it points down now
    assert artwork.validate_placement({**CORNER, "x_mm": 0.0}, PAGE) is None
    # Numbers stored with it are never used, and it always opens the scanner.
    stale = {**CORNER, "qr": {"joined": "corner", "link": "label", "x_mm": 80.0, "y_mm": 70.0, "size_mm": 30.0}}
    assert artwork.resolved_qr(stale) == {"joined": "corner", "link": "common", **artwork.corner_qr(CORNER)}
    # Only this QR may be under 12 mm.
    assert "at least 12" in artwork.validate_placement({**BASE, "qr": {"x_mm": 60.0, "y_mm": 5.0, "size_mm": 4.9}}, PAGE)


def test_a_link_too_long_for_the_corner_is_refused(monkeypatch):
    for link in ("HTTPS://SCAN.EXAMPLE.TEST/S", "https://tscn.in/s", ""):
        monkeypatch.setattr(config, "SHORT_LINK", link)
        with pytest.raises(ValueError):
            artwork.short_link()


@pytest.mark.parametrize("sheet", [False, True])
def test_a_colour_run_prints_it_on_every_label(world, monkeypatch, sheet):
    from pypdf import PdfReader
    monkeypatch.setattr(config, "VERIFY_BASE_URL", "")                   # this QR doesn't use that address
    brand, staff = world.brand(), world.account("godmode")
    cfg = world.artwork(brand)
    changes = {"placement": CORNER}
    if sheet:
        changes["sheet"] = {**artwork.sheet_defaults(), "enabled": True}
    saved = world.client.patch(f"/api/brand/artwork/{cfg}", headers=staff, params={"brand_id": brand}, json=changes)
    assert saved.status_code == 200, saved.text
    assert saved.json()["placement"]["qr"] == {"joined": "corner", "link": "common", **artwork.corner_qr(CORNER)}
    # What the dashboard sends back later (the stored numbers) is accepted too.
    again = world.client.patch(f"/api/brand/artwork/{cfg}", headers=staff, params={"brand_id": brand},
                               json={"placement": saved.json()["placement"]})
    assert again.status_code == 200, again.text

    drawn, others = [], []
    real = artwork.draw_corner_qr
    monkeypatch.setattr(artwork, "draw_corner_qr", lambda c, *a: (drawn.append(a), real(c, *a))[1])
    monkeypatch.setattr(artwork, "_draw_label_qr", lambda *a: others.append(a))
    made = world.job(staff, cfg, brand_id=brand, quantity=3, label_format="NH-C1")
    assert made.status_code == 200, made.text
    got = world.client.get(f"/api/brand/print-jobs/{made.json()['id']}/files/0", headers=staff, params={"brand_id": brand})
    assert got.status_code == 200, got.text
    assert len(drawn) == 3 and others == []                              # no second QR beside it
    assert len(PdfReader(io.BytesIO(got.content)).pages) == (1 if sheet else 3)


def test_a_classic_run_does_not_take_it(world):
    brand = world.brand()
    cfg = world.artwork(brand, qr={"joined": "corner"})
    refused = world.job(world.account("brand_admin", brand_id=brand), cfg, quantity=2)
    assert refused.status_code == 422 and "colour-matrix labels only" in refused.text


def test_without_the_short_link_it_is_refused_when_saved(world, monkeypatch):
    monkeypatch.setattr(config, "SHORT_LINK", "")
    brand = world.brand()
    cfg = world.artwork(brand)
    refused = world.client.patch(f"/api/brand/artwork/{cfg}", headers=world.account("brand_admin", brand_id=brand),
                                 json={"placement": CORNER})
    assert refused.status_code == 422 and "SHORT_LINK" in refused.text


def test_the_proof_shows_the_label_type_that_will_print(world, monkeypatch):
    brand = world.brand()
    cfg = world.artwork(brand, qr={"joined": "corner"})
    colour = []
    real = artwork.draw_matrix_code
    monkeypatch.setattr(artwork, "draw_matrix_code", lambda *a: (colour.append(1), real(*a))[1])
    staff, admin = world.account("godmode"), world.account("brand_admin", brand_id=brand)

    def proof(headers, **params):
        return world.client.get(f"/api/brand/artwork/{cfg}/proof", headers=headers, params=params)

    assert proof(staff, brand_id=brand, label_format="NH-C1").status_code == 200 and colour == [1]
    assert proof(admin, label_format="NH-C1").status_code == 403
    assert proof(admin).status_code == 200 and colour == [1]


def test_a_qr_drawn_again_is_the_same_qr():
    """The QR is worked out once for a run; the second label must carry exactly what the first one does."""
    from pypdf import PdfReader
    from reportlab.pdfgen import canvas

    def page(draw):
        out = io.BytesIO()
        c = canvas.Canvas(out, pagesize=(200, 200))
        draw(c)
        c.save()
        return PdfReader(io.BytesIO(out.getvalue())).pages[0].get_contents().get_data()

    for draw in (lambda c: artwork.draw_qr_text(c, "https://example.test/a", 10, 10, 18),
                 lambda c: artwork.draw_corner_qr(c, 10, 10, 7.5)):
        artwork._qr_drawing.cache_clear()
        artwork._corner_rows.cache_clear()
        assert page(draw) == page(draw)
    assert page(lambda c: artwork.draw_qr_text(c, "https://example.test/a", 10, 10, 18)) != page(
        lambda c: artwork.draw_qr_text(c, "https://example.test/b", 10, 10, 18))
