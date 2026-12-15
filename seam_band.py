"""The seal band: one fixed drawing, identical on every label.

It answers one question — has this pack been opened — and nothing else. Identity stays with
the SecureCode, so the band carries no serial, needs no seed and is the same on every label
ever printed. That is what lets it ride along on the plate instead of being overprinted.

How it is read, because it decides the geometry:

    Each bar is fitted on the flat part of each face and extended to the fold. On an intact
    label the two extensions meet the fold at the same point; on a re-sealed one they don't,
    and the gap between them is the slip. Coincidence on a line survives any projection, so
    this holds at any viewing angle and over any fold angle — which is what makes it work on
    a box corner, where the two halves sit on perpendicular faces.

Three things follow, and none of them are style choices:

  - The bar spacing is irregular. Not for secrecy: if every bar were identical at one pitch,
    a slip of exactly one pitch would read as no slip at all.
  - A few bars are slanted. With every bar square to the fold the rotation estimate is badly
    conditioned.
  - Nothing is measured within `DEAD_MM` of the fold. A carton edge is a radius, not a knife
    edge, and the label over it lies on neither face.

The fold is *found* from where the bars kink, never assumed to be in a fixed place, so a
label applied off-centre costs nothing as long as the fold lands inside the band.
"""
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas as rl_canvas

#: Half the crease allowance: no measurement is read within this of the fold.
DEAD_MM = 2.0
#: Corner markers. Nested squares give a 1:1:2:1:1 run through the centre — the same
#: signature a QR finder pattern has, so a phone can find them with textbook code.
FIDUCIAL_MM = 2.4
INSET_MM = 1.3
#: Clear space above and below the bars, between them and the fiducial rows.
GUTTER_MM = 0.9
#: Side margin. The bars need no room for the fiducials: those sit in the rows above and
#: below the bars, so the full width is theirs.
MARGIN_MM = 0.8
BAR_INK = (0, 0, 0, 1)      # CMYK black
MARK_INK = (0, 0.92, 0.75, 0.22)  # the red of the fold marks

# One draw of the dice, frozen for good: (width, gap to the next, slant in degrees).
FROZEN_BARS = [
    (0.50, 1.25, 0), (0.32, 1.00, 0), (0.62, 1.45, 0), (0.38, 1.10, 16), (0.55, 1.30, 0),
    (0.30, 1.55, 0), (0.66, 1.05, 0), (0.42, 1.40, -16), (0.52, 1.15, 0), (0.34, 1.50, 0),
    (0.60, 1.08, 0), (0.44, 1.35, 0), (0.36, 1.52, 16), (0.58, 1.18, 0), (0.48, 1.42, 0),
]


def bar_columns(width_mm: float) -> list[tuple[float, float, float]]:
    """Bar positions across the band, as (x, width, slant). The same every time."""
    out: list[tuple[float, float, float]] = []
    x, i = MARGIN_MM, 0
    while x < width_mm - MARGIN_MM:
        w, gap, slant = FROZEN_BARS[i % len(FROZEN_BARS)]
        if x + w > width_mm - MARGIN_MM:
            break
        out.append((x, w, slant))
        x += w + gap
        i += 1
    return out


def fits(width_mm: float, height_mm: float) -> str | None:
    """Why this size can't carry a readable band, or None when it can."""
    if len(bar_columns(width_mm)) < 4:
        return "The band is too narrow to carry enough bars — make it wider."
    if height_mm < 2 * (INSET_MM + FIDUCIAL_MM + GUTTER_MM + DEAD_MM + 3):
        return "The band is too short for the crease allowance — make it longer across the fold."
    return None


def draw_seam_band(c: rl_canvas.Canvas, left_pt: float, bottom_pt: float,
                   width_mm: float, height_mm: float) -> None:
    """Draw the band with its lower-left corner at (left_pt, bottom_pt), fold across the middle."""
    w, h = width_mm * mm, height_mm * mm
    fid, inset = FIDUCIAL_MM * mm, INSET_MM * mm
    c.saveState()
    c.translate(left_pt, bottom_pt)

    # Bars run the full height, so a tear breaks them where a shopper can see it.
    bar_top = h - (inset + fid + GUTTER_MM * mm)
    bar_bottom = inset + fid + GUTTER_MM * mm
    c.setFillColorCMYK(*BAR_INK)
    for x_mm, bar_w, slant in bar_columns(width_mm):
        x, bw = x_mm * mm, bar_w * mm
        if slant:
            # A parallelogram: the same bar, leaning. Its two ends still lie on one line.
            lean = (bar_top - bar_bottom) * (slant / 90) * 0.18
            path = c.beginPath()
            path.moveTo(x, bar_bottom)
            path.lineTo(x + bw, bar_bottom)
            path.lineTo(x + bw + lean, bar_top)
            path.lineTo(x + lean, bar_top)
            path.close()
            c.drawPath(path, stroke=0, fill=1)
        else:
            c.rect(x, bar_bottom, bw, bar_top - bar_bottom, stroke=0, fill=1)

    # Four markers, two per face: each side of the tear gets its own anchor pair, so no single
    # fit can span the fold and quietly absorb the very slip being measured.
    for fx, fy in ((inset, inset), (w - fid - inset, inset),
                   (inset, h - fid - inset), (w - fid - inset, h - fid - inset)):
        c.setFillColorCMYK(*BAR_INK)
        c.rect(fx, fy, fid, fid, stroke=0, fill=1)
        c.setFillColorCMYK(0, 0, 0, 0)
        c.rect(fx + fid / 6, fy + fid / 6, fid * 2 / 3, fid * 2 / 3, stroke=0, fill=1)
        c.setFillColorCMYK(*BAR_INK)
        c.rect(fx + fid / 3, fy + fid / 3, fid / 3, fid / 3, stroke=0, fill=1)

    # Where the fold should land. Nothing is printed on the fold itself.
    c.setFillColorCMYK(*MARK_INK)
    for x0, direction in ((0.0, 1.0), (w, -1.0)):
        path = c.beginPath()
        path.moveTo(x0, h / 2 - 0.8 * mm)
        path.lineTo(x0 + direction * 1.5 * mm, h / 2)
        path.lineTo(x0, h / 2 + 0.8 * mm)
        path.close()
        c.drawPath(path, stroke=0, fill=1)

    c.restoreState()
