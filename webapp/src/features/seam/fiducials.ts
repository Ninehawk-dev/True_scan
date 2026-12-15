/**
 * Finding the band's four corner markers.
 *
 * Each marker is three nested squares, and the sizes were chosen so that a line through the
 * middle of one crosses dark, light, dark, light, dark in the proportions 1:1:2:1:1 — the
 * same signature a QR code's corner squares have. That run of five is what is searched for,
 * across the image and then down through each candidate, so a marker has to look right both
 * ways before it counts.
 *
 * Why this rather than measuring the bars: a ratio between neighbouring runs is unchanged by
 * how bright the room is, how far away the phone is held, or how the label is tilted, and it
 * is a local pattern rather than a statistic over the whole frame. Packaging around the
 * label, the SecureCode beside it and the shadow across the middle do not produce it. The
 * bars, measured globally, can be confused by all of those.
 *
 * What the markers are then good for, which the bars alone cannot do:
 *
 *   - They say the drawing really is ours, by presence rather than by a threshold.
 *   - Two of them sit on each face, so they give the fold's line without needing the bars to
 *     kink — which is what a label lying flat does not do, and why a flat pack currently
 *     cannot be read at all.
 *   - They give the band's outline, so the guide on screen can be the shape of the label in
 *     front of the camera instead of a generic strip.
 */

/** A corner marker, found in the image. */
export interface Marker {
  x: number;
  y: number;
  /** One unit of the 1:1:2:1:1 run, in pixels. The whole marker is six of these. */
  module: number;
}

/** The five runs a line through a marker's middle must cross, in modules. */
const PATTERN = [1, 1, 2, 1, 1];
const PATTERN_TOTAL = 6;
/** How far each run may stray from its share, as a fraction of one module. */
const TOLERANCE = 0.6;
/** Rows are sampled rather than all read; a marker is many rows tall. */
const ROW_STEP = 2;

/** Does this run of five match 1:1:2:1:1 closely enough to be a marker's middle? */
function looksLikeMarker(runs: number[]): number {
  let total = 0;
  for (const run of runs) {
    if (run <= 0) return 0;
    total += run;
  }
  if (total < PATTERN_TOTAL) return 0;
  const module = total / PATTERN_TOTAL;
  const slack = module * TOLERANCE;
  for (let i = 0; i < PATTERN.length; i += 1) {
    if (Math.abs((PATTERN[i] as number) * module - (runs[i] as number)) > slack) return 0;
  }
  return module;
}

/** Lengths of alternating runs along a row, starting with whatever the first pixel is. */
function rowRuns(pixels: Uint8ClampedArray, w: number, y: number, cut: number) {
  const runs: number[] = [];
  const dark: boolean[] = [];
  let current = (pixels[y * w] as number) <= cut;
  let length = 0;
  for (let x = 0; x < w; x += 1) {
    const isDark = (pixels[y * w + x] as number) <= cut;
    if (isDark === current) {
      length += 1;
    } else {
      runs.push(length);
      dark.push(current);
      current = isDark;
      length = 1;
    }
  }
  runs.push(length);
  dark.push(current);
  return { runs, dark };
}

/** Walk up or down the column at x, measuring the same five runs vertically. */
function columnModule(pixels: Uint8ClampedArray, w: number, h: number, x: number, y: number, cut: number): number {
  const at = (yy: number) => (pixels[yy * w + x] as number) <= cut;
  if (!at(y)) return 0;
  // The centre square, then outwards through light, dark on each side.
  let up = 0;
  let yy = y;
  while (yy > 0 && at(yy - 1)) {
    yy -= 1;
    up += 1;
  }
  let down = 0;
  yy = y;
  while (yy < h - 1 && at(yy + 1)) {
    yy += 1;
    down += 1;
  }
  const centre = up + down + 1;
  const runs = [0, 0, centre, 0, 0];
  // Light above, then dark above that.
  let top = y - up - 1;
  while (top >= 0 && !at(top)) {
    runs[1] = (runs[1] as number) + 1;
    top -= 1;
  }
  while (top >= 0 && at(top)) {
    runs[0] = (runs[0] as number) + 1;
    top -= 1;
  }
  let bottom = y + down + 1;
  while (bottom < h && !at(bottom)) {
    runs[3] = (runs[3] as number) + 1;
    bottom += 1;
  }
  while (bottom < h && at(bottom)) {
    runs[4] = (runs[4] as number) + 1;
    bottom += 1;
  }
  return looksLikeMarker(runs);
}

/**
 * Every corner marker in the frame.
 *
 * `cut` is the dark/light threshold; pass the same one the rest of the measurement uses so
 * the two agree about what counts as ink.
 */
export function findMarkers(pixels: Uint8ClampedArray, w: number, h: number, cut: number): Marker[] {
  const found: Marker[] = [];
  for (let y = ROW_STEP; y < h; y += ROW_STEP) {
    const { runs, dark } = rowRuns(pixels, w, y, cut);
    let x = 0;
    for (let i = 0; i + 4 < runs.length; i += 1) {
      const width = runs[i] as number;
      // The run of five has to start on ink, or it is the gap between two markers.
      if (dark[i]) {
        const window = runs.slice(i, i + 5) as number[];
        const module = looksLikeMarker(window);
        if (module > 0) {
          // The middle of the centre run, which is the marker's middle across.
          const centreX = Math.round(x + width + (runs[i + 1] as number) + (runs[i + 2] as number) / 2);
          const down = columnModule(pixels, w, h, centreX, y, cut);
          // Both ways through the same point, and at the same scale: a bar end or a letter
          // can pass one of those tests, not both.
          if (down > 0 && Math.abs(down - module) <= Math.max(module, down) * 0.5) {
            found.push({ x: centreX, y, module: (module + down) / 2 });
          }
        }
      }
      x += width;
    }
  }
  return cluster(found);
}

/**
 * Collapse the many rows that saw the same marker into one point each.
 *
 * A marker is several modules tall, so every other row through it reports it. Averaging them
 * also places it more precisely than any single row could.
 */
function cluster(found: Marker[]): Marker[] {
  const groups: Marker[][] = [];
  for (const marker of found) {
    const near = groups.find((group) => {
      const first = group[0] as Marker;
      const reach = Math.max(first.module, marker.module) * 3;
      return Math.abs(first.x - marker.x) <= reach && Math.abs(first.y - marker.y) <= reach;
    });
    if (near) near.push(marker);
    else groups.push([marker]);
  }
  return groups
    // A real marker is seen on several rows; a one-row hit is something else that lined up.
    .filter((group) => group.length >= 2)
    .map((group) => ({
      x: group.reduce((sum, m) => sum + m.x, 0) / group.length,
      y: group.reduce((sum, m) => sum + m.y, 0) / group.length,
      module: group.reduce((sum, m) => sum + m.module, 0) / group.length,
    }));
}

/** A point in the frame. */
export interface Point { x: number; y: number }

/**
 * The four markers sorted into the corners of the band: near pair first, then far pair,
 * each pair ordered along the band. Null unless exactly four were found.
 *
 * "Near" and "far" are just the two sides of the fold; which is which does not matter, only
 * that the two are told apart. They are separated along whichever direction the markers are
 * least spread in, because that is across the band whatever angle it is held at.
 */
export function corners(markers: Marker[]): [Point, Point, Point, Point] | null {
  if (markers.length !== 4) return null;
  const mx = markers.reduce((sum, m) => sum + m.x, 0) / 4;
  const my = markers.reduce((sum, m) => sum + m.y, 0) / 4;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const m of markers) {
    sxx += (m.x - mx) ** 2;
    syy += (m.y - my) ** 2;
    sxy += (m.x - mx) * (m.y - my);
  }
  // The band's long axis, and the direction across it.
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const along = (p: Marker) => (p.x - mx) * Math.cos(theta) + (p.y - my) * Math.sin(theta);
  const across = (p: Marker) => -(p.x - mx) * Math.sin(theta) + (p.y - my) * Math.cos(theta);
  const sorted = [...markers].sort((a, b) => across(a) - across(b));
  const side = (pair: Marker[]) => [...pair].sort((a, b) => along(a) - along(b)) as [Marker, Marker];
  const [n0, n1] = side(sorted.slice(0, 2));
  const [f0, f1] = side(sorted.slice(2));
  return [n0, n1, f1, f0];
}

/**
 * The fold, from the markers alone.
 *
 * The markers sit the same distance in from each end of the band, so the fold runs exactly
 * midway between the two pairs — in the band's own millimetres. In the picture it does not,
 * because perspective does not keep midpoints, so the halfway line is found by mapping the
 * unit square onto the four markers and taking the image of its middle. For a band lying
 * flat that is exact, and it needs no help from the bars at all: a flat label's bars do not
 * kink, which is why a flat pack could not be read before this.
 *
 * Folded over a corner the four markers are not on one plane, so this is an estimate rather
 * than the answer — a good enough starting point for the fit that follows to settle from.
 */
export function foldFromMarkers(markers: Marker[]): { a: Point; b: Point } | null {
  const quad = corners(markers);
  if (!quad) return null;
  const map = squareToQuad(quad);
  return map ? { a: map(0, 0.5), b: map(1, 0.5) } : null;
}

/**
 * The projective map taking the unit square's corners onto four given points, in order.
 * Closed form, because the source being the unit square collapses most of the algebra.
 */
export function squareToQuad(quad: [Point, Point, Point, Point]): ((u: number, v: number) => Point) | null {
  const [p0, p1, p2, p3] = quad;
  const sx = p0.x - p1.x + p2.x - p3.x;
  const sy = p0.y - p1.y + p2.y - p3.y;
  let g = 0;
  let h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const dx1 = p1.x - p2.x;
    const dx2 = p3.x - p2.x;
    const dy1 = p1.y - p2.y;
    const dy2 = p3.y - p2.y;
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-9) return null;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  const a = p1.x - p0.x + g * p1.x;
  const b = p3.x - p0.x + h * p3.x;
  const c = p0.x;
  const d = p1.y - p0.y + g * p1.y;
  const e = p3.y - p0.y + h * p3.y;
  const f = p0.y;
  return (u: number, v: number) => {
    const w = g * u + h * v + 1;
    if (Math.abs(w) < 1e-9) return { x: p0.x, y: p0.y };
    return { x: (a * u + b * v + c) / w, y: (d * u + e * v + f) / w };
  };
}
