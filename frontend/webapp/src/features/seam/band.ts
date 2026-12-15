/**
 * The printed seal band, as the phone expects to find it.
 *
 * Mirrors `seam_band.py` in the engine — the press and the camera have to agree on one
 * drawing, so the numbers below are the same frozen dice roll, and a test checks the bar
 * positions against the engine's own list. Nothing here is a tuning knob.
 */

/** Half the crease allowance: nothing is measured within this of the fold. */
export const DEAD_MM = 2.0;
export const FIDUCIAL_MM = 2.4;
export const INSET_MM = 1.3;
export const GUTTER_MM = 0.9;
export const MARGIN_MM = 0.8;

/** (width, gap to the next, slant in degrees). */
export const FROZEN_BARS: ReadonlyArray<readonly [number, number, number]> = [
  [0.5, 1.25, 0], [0.32, 1.0, 0], [0.62, 1.45, 0], [0.38, 1.1, 16], [0.55, 1.3, 0],
  [0.3, 1.55, 0], [0.66, 1.05, 0], [0.42, 1.4, -16], [0.52, 1.15, 0], [0.34, 1.5, 0],
  [0.6, 1.08, 0], [0.44, 1.35, 0], [0.36, 1.52, 16], [0.58, 1.18, 0], [0.48, 1.42, 0],
];

export interface BarColumn {
  /** Millimetres from the band's left edge. */
  x: number;
  width: number;
  /** Degrees off square to the fold. A few bars lean, or the rotation estimate is weak. */
  slant: number;
}

/** Where the bars fall across a band of this width. The same every time, on every label. */
export function barColumns(widthMm: number): BarColumn[] {
  const out: BarColumn[] = [];
  const limit = widthMm - MARGIN_MM;
  let x = MARGIN_MM;
  for (let i = 0; x < limit && i < 1000; i += 1) {
    // The bar has to fit; its gap may run off the end.
    const spec = FROZEN_BARS[i % FROZEN_BARS.length] as readonly [number, number, number];
    const [width, gap, slant] = spec;
    if (x + width > limit) break;
    out.push({ x, width, slant });
    x += width + gap;
  }
  return out;
}

/**
 * How far a bar's top leans from its bottom, in mm, for a band of this height.
 * Mirrors the parallelogram the engine draws.
 */
export function barLean(slant: number, heightMm: number): number {
  const barSpan = heightMm - 2 * (INSET_MM + FIDUCIAL_MM + GUTTER_MM);
  return barSpan * (slant / 90) * 0.18;
}

/** The band's drawn extent above and below the fold, excluding the fiducial rows. */
export function barSpan(heightMm: number): { top: number; bottom: number } {
  const edge = INSET_MM + FIDUCIAL_MM + GUTTER_MM;
  return { top: edge, bottom: heightMm - edge };
}
