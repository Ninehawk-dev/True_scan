/**
 * Reading the slip off one frame.
 *
 * The whole measurement happens in raw image coordinates. Each bar is fitted on the flat
 * part of each face and extended to the fold; on an intact label the two extensions meet
 * the fold at the same point, and the gap between them is the slip. Points coinciding on a
 * line is a projective property, so it survives any camera angle and any fold angle — which
 * is what lets this work on a box corner, where the two halves sit on different planes and
 * no single rectification would be correct. Nothing here flattens the image.
 *
 * The two faces are read independently and then paired by the bar spacing rather than by
 * which bar is nearest. That is what the irregular spacing is for: pairing by proximity
 * fails exactly when the slip approaches one bar pitch, which is the case that matters.
 *
 * It assumes the band is held roughly level in frame, the bars running up and down: that is
 * what the capture screen asks for, and it is what makes "fit x against y" the right fit.
 */
import { DEAD_MM, FROZEN_BARS } from './band';
import { findMarkers, foldFromMarkers, type Marker } from './fiducials';

export interface Fold { x: number; y: number; dx: number; dy: number }

export interface Measurement {
  ok: boolean;
  /** Why no reading could be taken, in words the person holding the phone can act on. */
  reason?: string;
  /** Median slip in millimetres. The headline number. */
  slipMm?: number;
  /** How much the bars disagree, in mm. A high spread means the reading is not to be trusted. */
  spreadMm?: number;
  /** How many bars were paired across the fold. */
  bars?: number;
  pxPerMm?: number;
  fold?: Fold;
  /** How well the bars matched the frozen spacing, as a share of one bar's pitch. */
  fitError?: number;
  /** The corner markers found, for drawing the band's outline and for knowing it is ours. */
  markers?: Marker[];
  /** How far the reading got and what it had at each step. Present whether it worked or not. */
  saw?: Saw;
  /** True when the fold came from the markers rather than from the bars bending. */
  foldFromMarkers?: boolean;
}

/**
 * What the frame gave up, step by step.
 *
 * Reported on every path, including the ones that refuse. A refusal that only says "seal not
 * checked" leaves whoever is holding the phone and whoever is fixing it with the same
 * nothing; the counts below say which step gave way, and they are different problems: no
 * bars traced is a camera pointed at the wrong thing or too far away, bars traced but one
 * side of the fold empty is the fold being in the wrong place.
 */
export interface Saw {
  markers: number;
  /** Bar columns followed down the frame. */
  tracks: number;
  /** Bars whose line was fitted and extended to the fold, on each side of it. */
  near: number;
  far: number;
  /** The step that gave way, or 'read' when none did. */
  stage: 'no-bars' | 'no-fold' | 'one-side' | 'lopsided' | 'no-scale' | 'no-pairing' | 'not-a-band' | 'read';
}

const MIN_BARS = 6;
/** How lopsided the two faces may look before the steeper one is too thin to fit. */
const MIN_SQUASH = 0.35;
/** The least of a face's depth a half-bar must cover before its aim is worth trusting. */
const MIN_AIM = 0.35;
const MIN_ROWS = 6;
const MIN_SEGMENT_ROWS = 4;

/**
 * Millimetres from one bar's centre to the next's, over the frozen sequence. Centre to
 * centre, not edge to edge: a bar is found by its centreline and the bars differ in width.
 */
const CENTRE_PITCHES_MM = FROZEN_BARS.map(([width, gap], i) => {
  const next = FROZEN_BARS[(i + 1) % FROZEN_BARS.length] as readonly [number, number, number];
  return gap + (width + next[0]) / 2;
});
const MEAN_PITCH_MM = CENTRE_PITCHES_MM.reduce((sum, p) => sum + p, 0) / CENTRE_PITCHES_MM.length;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

export function otsu(pixels: Uint8ClampedArray): number {
  const hist = new Array<number>(256).fill(0);
  for (const value of pixels) hist[value] = (hist[value] as number) + 1;
  const total = pixels.length;
  let sum = 0;
  for (let i = 0; i < 256; i += 1) sum += i * (hist[i] as number);
  let back = 0;
  let weight = 0;
  let best = 0;
  let cut = 128;
  for (let t = 0; t < 256; t += 1) {
    weight += hist[t] as number;
    if (weight === 0) continue;
    const fore = total - weight;
    if (fore === 0) break;
    back += t * (hist[t] as number);
    const between = weight * fore * (back / weight - (sum - back) / fore) ** 2;
    if (between > best) {
      best = between;
      cut = t;
    }
  }
  return cut;
}

interface Run { from: number; to: number; centre: number }

/**
 * Keep the bars and drop everything else dark in the row.
 *
 * Whatever the band is stuck to is often darker than its paper, so a threshold that finds
 * ink also finds the packaging on either side. Those runs are nothing like a bar: they are
 * many times wider. Measuring the row against its own bars rather than a fixed width keeps
 * this working at any distance from the camera.
 */
function barLike(runs: Run[]): Run[] {
  if (runs.length < 3) return runs;
  const widths = runs.map((r) => r.to - r.from + 1).sort((a, b) => a - b);
  const typical = widths[Math.floor(widths.length / 2)] as number;
  return runs.filter((r) => r.to - r.from + 1 <= Math.max(3, typical * 4));
}

/**
 * Where a bar's centre really is, to a fraction of a pixel.
 *
 * Taking the midpoint of the pixels that happened to fall under the threshold quantises every
 * bar to half a pixel, and at twelve pixels per millimetre that noise is a tenth of the gap
 * between bars — enough to drown the spacing pattern that identifies this band, and enough to
 * blur the slip itself. Weighting by how dark each pixel is, including the part-shaded ones at
 * each edge, recovers the centre far more finely for the cost of one more pass.
 */
function centreOf(pixels: Uint8ClampedArray, w: number, y: number, from: number, to: number, cut: number): number {
  let weight = 0;
  let moment = 0;
  for (let x = Math.max(0, from - 1); x <= Math.min(w - 1, to + 1); x += 1) {
    const darkness = cut - (pixels[y * w + x] as number);
    if (darkness > 0) {
      weight += darkness;
      moment += darkness * x;
    }
  }
  return weight > 0 ? moment / weight : (from + to) / 2;
}

function runsInRow(pixels: Uint8ClampedArray, w: number, y: number, cut: number): Run[] {
  const out: Run[] = [];
  let start = -1;
  for (let x = 0; x < w; x += 1) {
    const dark = (pixels[y * w + x] as number) <= cut;
    if (dark && start < 0) start = x;
    if (!dark && start >= 0) {
      out.push({ from: start, to: x - 1, centre: centreOf(pixels, w, y, start, x - 1, cut) });
      start = -1;
    }
  }
  if (start >= 0) out.push({ from: start, to: w - 1, centre: centreOf(pixels, w, y, start, w - 1, cut) });
  return barLike(out);
}

interface Track { ys: number[]; xs: number[] }

/**
 * Follow each bar down the frame, row by row.
 *
 * A track is deliberately not carried across the fold: on a broken seal the bar jumps
 * sideways there, and guessing which piece belongs to which bar is the one thing this
 * measurement must not do by eye. The two halves are matched later, by their spacing.
 */
function traceBars(pixels: Uint8ClampedArray, w: number, h: number, cut: number) {
  const rows: Array<{ y: number; centres: number[] }> = [];
  let widest = 0;
  for (let y = 0; y < h; y += 1) {
    const runs = runsInRow(pixels, w, y, cut);
    widest = Math.max(widest, runs.length);
    rows.push({ y, centres: runs.map((r) => r.centre) });
  }
  // Rows carrying the bars have a run per bar; the fiducial rows have a handful, the label none.
  const barRows = rows.filter((r) => r.centres.length >= Math.max(MIN_BARS, widest * 0.5));
  if (barRows.length < MIN_ROWS) return { tracks: [] as Track[], pitch: 0, top: 0, bottom: 0 };

  const first = barRows[0] as { y: number; centres: number[] };
  const gaps: number[] = [];
  for (let i = 1; i < first.centres.length; i += 1) {
    gaps.push((first.centres[i] as number) - (first.centres[i - 1] as number));
  }
  const pitch = median(gaps);
  // A bar never moves more than a fraction of the gap to its neighbour between two rows.
  const jump = Math.max(2, pitch * 0.25);

  const tracks: Track[] = [];
  let open: Array<{ track: Track; x: number }> = [];
  for (const row of barRows) {
    const next: Array<{ track: Track; x: number }> = [];
    const taken = new Set<Track>();
    for (const centre of row.centres) {
      let best: { track: Track; x: number } | null = null;
      let bestGap = jump;
      for (const candidate of open) {
        if (taken.has(candidate.track)) continue;
        const gap = Math.abs(candidate.x - centre);
        if (gap < bestGap) {
          best = candidate;
          bestGap = gap;
        }
      }
      const track = best ? best.track : { ys: [], xs: [] };
      if (!best) tracks.push(track);
      track.ys.push(row.y);
      track.xs.push(centre);
      taken.add(track);
      next.push({ track, x: centre });
    }
    open = next;
  }
  const top = (barRows[0] as { y: number }).y;
  const bottom = (barRows[barRows.length - 1] as { y: number }).y;
  return { tracks: tracks.filter((t) => t.ys.length >= MIN_SEGMENT_ROWS), pitch, top, bottom };
}

interface Line { a: number; b: number; ss: number }

/** Least-squares x = a + b·y over a slice of a track. */
function fitLine(ys: number[], xs: number[], from: number, to: number): Line | null {
  const n = to - from;
  if (n < MIN_SEGMENT_ROWS) return null;
  let sy = 0;
  let sx = 0;
  let syy = 0;
  let sxy = 0;
  for (let i = from; i < to; i += 1) {
    const y = ys[i] as number;
    const x = xs[i] as number;
    sy += y;
    sx += x;
    syy += y * y;
    sxy += x * y;
  }
  const denom = n * syy - sy * sy;
  if (Math.abs(denom) < 1e-9) return null;
  const b = (n * sxy - sy * sx) / denom;
  const a = (sx - b * sy) / n;
  let ss = 0;
  for (let i = from; i < to; i += 1) {
    const r = (xs[i] as number) - (a + b * (ys[i] as number));
    ss += r * r;
  }
  return { a, b, ss };
}

/** Where this bar bends: the row that best splits it into two straight pieces. */
function kinkOf(track: Track, dead: number): { x: number; y: number } | null {
  const n = track.ys.length;
  let best: { x: number; y: number; ss: number } | null = null;
  for (let k = 0; k < n; k += 1) {
    const y = track.ys[k] as number;
    let above = 0;
    while (above < n && (track.ys[above] as number) < y - dead) above += 1;
    let below = n;
    while (below > 0 && (track.ys[below - 1] as number) > y + dead) below -= 1;
    const up = fitLine(track.ys, track.xs, 0, above);
    const down = fitLine(track.ys, track.xs, below, n);
    if (!up || !down) continue;
    const ss = up.ss + down.ss;
    if (!best || ss < best.ss) best = { y, x: (up.a + up.b * y + down.a + down.b * y) / 2, ss };
  }
  return best ? { x: best.x, y: best.y } : null;
}

/** Total-least-squares line through a set of points: a point and a unit direction. */
function lineThrough(points: Array<{ x: number; y: number }>): Fold {
  const n = points.length;
  let mx = 0;
  let my = 0;
  for (const p of points) {
    mx += p.x / n;
    my += p.y / n;
  }
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of points) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { x: mx, y: my, dx: Math.cos(theta), dy: Math.sin(theta) };
}

/** A fold line through two points, as a point and a unit direction. */
function foldThrough(ends: { a: { x: number; y: number }; b: { x: number; y: number } }): Fold {
  const dx = ends.b.x - ends.a.x;
  const dy = ends.b.y - ends.a.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: ends.a.x, y: ends.a.y, dx: dx / length, dy: dy / length };
}

const sideOf = (fold: Fold, x: number, y: number) => -(x - fold.x) * fold.dy + (y - fold.y) * fold.dx;

/**
 * A line straight across the middle of the bars, square to them.
 *
 * The last resort, and the one that needs nothing but the bars themselves. The fold runs at
 * right angles to them, so their own direction gives its direction, and the middle of what
 * has been traced gives its place.
 *
 * On a label lying flat this is not a guess but the answer: both halves of a bar are then
 * parallel, so extending them to any line across the band gives the same gap. Where the line
 * sits does not change the reading, only that it separates the two halves — and the middle
 * is where both sides have the most bars to fit. Whereas a line found from bends that are
 * not there lands wherever the noise fell, often near an end, leaving one side with nothing
 * on it. That is the "both sides of the band need to be in shot" refusal on a flat pack.
 */
function foldAcrossBars(tracks: Track[]): Fold | null {
  const slopes: number[] = [];
  let sx = 0;
  let sy = 0;
  let count = 0;
  for (const track of tracks) {
    const line = fitLine(track.ys, track.xs, 0, track.ys.length);
    if (line) slopes.push(line.b);
    for (let i = 0; i < track.ys.length; i += 1) {
      sx += track.xs[i] as number;
      sy += track.ys[i] as number;
      count += 1;
    }
  }
  if (slopes.length < MIN_BARS || count === 0) return null;
  // Bars run (b, 1) for each step down the frame; the fold is square to that.
  const b = median(slopes);
  const length = Math.hypot(1, b);
  return { x: sx / count, y: sy / count, dx: 1 / length, dy: -b / length };
}

/**
 * The fold from two markers, when only two were found.
 *
 * Two markers on the same face sit at opposite ends of the band, so the line between them
 * runs along it — parallel to the fold. Two at the same end sit across the band instead and
 * say nothing about its direction, and the two cases are told apart by how far apart they
 * are, the band being much longer than it is tall.
 *
 * Only the direction is taken from them, and for a label lying flat that is enough on its
 * own: both halves of a bar are then parallel, so extending them to any line across the band
 * gives the same gap between them. Where the line sits does not change the answer, only
 * that it separates the two halves — so it goes through the middle of the bars. A label
 * folded over a corner is a different matter, but that one has bends to find the fold by.
 */
function foldFromPair(markers: Marker[], tracks: Track[]): Fold | null {
  if (markers.length !== 2) return null;
  const [a, b] = markers as [Marker, Marker];
  const gap = Math.hypot(b.x - a.x, b.y - a.y);
  // Along the band, the markers are tens of modules apart; across it, only a handful.
  if (gap < Math.max(a.module, b.module) * 12) return null;
  const dx = (b.x - a.x) / gap;
  const dy = (b.y - a.y) / gap;
  let sum = 0;
  let count = 0;
  for (const track of tracks) {
    for (let i = 0; i < track.ys.length; i += 1) {
      sum += -(track.xs[i] as number) * dy + (track.ys[i] as number) * dx;
      count += 1;
    }
  }
  if (count === 0) return null;
  const middle = sum / count;
  // A point on the line through the middle of the bars, running the markers' direction.
  return { x: -middle * dy, y: middle * dx, dx, dy };
}

/**
 * The fold, found from the bars rather than assumed.
 *
 * A bar long enough to cross it gives a kink. A bar the trace dropped at the fold — which is
 * what a broken seal does — gives an endpoint instead. Both say where the fold is.
 */
function findFold(tracks: Track[], dead: number, top: number, bottom: number): Fold | null {
  const span = bottom - top;
  const middle = (top + bottom) / 2;
  const points: Array<{ x: number; y: number }> = [];
  for (const track of tracks) {
    const first = track.ys[0] as number;
    const last = track.ys[track.ys.length - 1] as number;
    if (last - first > span * 0.6) {
      const kink = kinkOf(track, dead);
      if (kink) points.push(kink);
    } else {
      const i = Math.abs(first - middle) < Math.abs(last - middle) ? 0 : track.ys.length - 1;
      points.push({ x: track.xs[i] as number, y: track.ys[i] as number });
    }
  }
  if (points.length < MIN_BARS) return null;
  let fold = lineThrough(points);
  // One robust pass: a bar that was read badly should not tilt the fold.
  const spread = median(points.map((p) => Math.abs(sideOf(fold, p.x, p.y))));
  const kept = points.filter((p) => Math.abs(sideOf(fold, p.x, p.y)) <= Math.max(2, spread * 3));
  if (kept.length >= MIN_BARS) fold = lineThrough(kept);
  return fold;
}

/** Where a fitted bar crosses the fold, as a distance along it. */
function crossing(line: Line, fold: Fold): number | null {
  const denom = fold.dx - line.b * fold.dy;
  if (Math.abs(denom) < 1e-9) return null;
  const t = (line.a + line.b * fold.y - fold.x) / denom;
  return Number.isFinite(t) ? t : null;
}

/**
 * Fit each half of a bar clear of the crease and extend it to the fold.
 *
 * The crease allowance is a distance on the label, not in the picture. Over a box corner one
 * face is seen almost edge-on, so the same two millimetres cover far fewer pixels there —
 * take the allowance off both faces in pixels and the steep face loses nearly all of itself,
 * leaving a sliver to extrapolate from and a confident wrong answer. So the allowance is
 * worked out once in millimetres and then converted per face, using each face's own extent.
 */
function crossings(tracks: Track[], fold: Fold, deadMmInPx: number, pitchPx: number) {
  const side = (track: Track, i: number) => sideOf(fold, track.xs[i] as number, track.ys[i] as number);
  const reach = (pick: (v: number) => boolean) => {
    const spans: number[] = [];
    for (const track of tracks) {
      let far = 0;
      for (let i = 0; i < track.ys.length; i += 1) {
        const d = side(track, i);
        if (pick(d)) far = Math.max(far, Math.abs(d));
      }
      if (far > 0) spans.push(far);
    }
    return spans.length ? median(spans) : 0;
  };
  const aboveReach = reach((d) => d < 0);
  const belowReach = reach((d) => d > 0);
  if (aboveReach <= 0 || belowReach <= 0) return { near: [], far: [], squash: 0 };

  // How much of a face the crease covers, as a share of that face — the same share of the
  // label on both, however differently the two are foreshortened.
  const faceMm = Math.max(aboveReach, belowReach) / Math.max(deadMmInPx / DEAD_MM, 1e-6);
  const share = Math.min(0.5, DEAD_MM / Math.max(faceMm, DEAD_MM * 2));
  const deadAbove = aboveReach * share;
  const deadBelow = belowReach * share;

  const near: Seen[] = [];
  const far: Seen[] = [];
  for (const track of tracks) {
    const n = track.ys.length;
    let above = 0;
    while (above < n && side(track, above) < -deadAbove) above += 1;
    let below = n;
    while (below > 0 && side(track, below - 1) > deadBelow) below -= 1;
    // A half-bar is only worth reading if it is long enough to aim with. A short stub is
    // extrapolated further than it is long, and a stub's error arrives at the fold magnified.
    const spans = (from: number, to: number, limit: number) => {
      if (to - from < MIN_SEGMENT_ROWS) return false;
      const a = Math.abs(side(track, from));
      const b = Math.abs(side(track, to - 1));
      return Math.abs(a - b) >= limit;
    };
    const up = spans(0, above, aboveReach * MIN_AIM) ? fitLine(track.ys, track.xs, 0, above) : null;
    if (up) {
      const t = crossing(up, fold);
      if (t !== null) near.push({ t, rows: above, line: up });
    }
    const down = spans(below, n, belowReach * MIN_AIM) ? fitLine(track.ys, track.xs, below, n) : null;
    if (down) {
      const t = crossing(down, fold);
      if (t !== null) far.push({ t, rows: n - below, line: down });
    }
  }
  const squash = Math.min(aboveReach, belowReach) / Math.max(aboveReach, belowReach);
  return { near: oneEach(near, pitchPx), far: oneEach(far, pitchPx), squash };
}

interface Seen { t: number; rows: number; line: Line }

/**
 * One crossing per bar.
 *
 * A bar can come back as two or three tracks — a row where the ink thins, a steep view, a
 * speck — and each fragment crosses the fold in nearly the same place. Left alone they
 * outnumber the bars and nothing lines up. Fragments that land within a fraction of the bar
 * spacing are the same bar, and the fit with the most rows behind it wins.
 */
function oneEach(seen: Seen[], pitchPx: number): Seen[] {
  const tol = Math.max(2, pitchPx * 0.4);
  const sorted = [...seen].sort((a, b) => a.t - b.t);
  const out: Seen[] = [];
  let best: Seen | null = null;
  for (const item of sorted) {
    if (best && item.t - best.t <= tol) {
      if (item.rows > best.rows) best = item;
      continue;
    }
    if (best) out.push(best);
    best = item;
  }
  if (best) out.push(best);
  return out;
}

/** Millimetres from the first bar of a run to the k-th, along the frozen sequence. */
function cumulativeMm(offset: number, k: number): number {
  let total = 0;
  if (k >= 0) {
    for (let j = 0; j < k; j += 1) total += CENTRE_PITCHES_MM[(offset + j) % CENTRE_PITCHES_MM.length] as number;
  } else {
    for (let j = -1; j >= k; j -= 1) {
      const idx = ((offset + j) % CENTRE_PITCHES_MM.length + CENTRE_PITCHES_MM.length) % CENTRE_PITCHES_MM.length;
      total -= CENTRE_PITCHES_MM[idx] as number;
    }
  }
  return total;
}

/**
 * Where every bar falls along the fold.
 *
 * Not a straight scale. Hold the phone square to the band and a millimetre is the same
 * number of pixels everywhere along it; swing it left or right and the far end of the band
 * crowds together, because that is what perspective does to points on a line. A single
 * pixels-per-millimetre figure then mis-numbers the bars towards the ends, a shifted
 * alignment fits better than the true one, and the answer comes back confident and wrong —
 * on an intact label, in the direction that says "opened".
 *
 * So the bars are fitted the way perspective actually maps a line onto a line: position =
 * (a·d + b) / (e·d + 1), where d is how far along the band the bar is in millimetres. The
 * straight-scale case is just e = 0, so holding the phone square costs nothing.
 */
interface Model {
  offset: number;
  a: number;
  b: number;
  e: number;
  /** How badly the bars fit the frozen sequence, as a share of one bar's spacing. */
  error: number;
}

const spanTo = (model: Model, k: number) => cumulativeMm(model.offset, k);
const predict = (model: Model, k: number) => {
  const d = spanTo(model, k);
  return (model.a * d + model.b) / (model.e * d + 1);
};
/** Pixels per millimetre at one bar — it differs along the band under perspective. */
const localScale = (model: Model, k: number) => {
  const d = spanTo(model, k);
  const denom = model.e * d + 1;
  return (model.a - model.b * model.e) / (denom * denom);
};

/**
 * Least squares for the three numbers, which is linear once the fraction is cleared:
 * t·(e·d + 1) = a·d + b  →  t = a·d + b − e·(d·t).
 */
function solve(ds: number[], ts: number[]): { a: number; b: number; e: number } | null {
  const n = ds.length;
  if (n < 3) return null;
  // Normal equations for the three columns [d, 1, −d·t].
  const m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const rhs = [0, 0, 0];
  for (let i = 0; i < n; i += 1) {
    const d = ds[i] as number;
    const t = ts[i] as number;
    const row = [d, 1, -d * t];
    for (let r = 0; r < 3; r += 1) {
      for (let c = 0; c < 3; c += 1) (m[r] as number[])[c] = ((m[r] as number[])[c] as number) + (row[r] as number) * (row[c] as number);
      rhs[r] = (rhs[r] as number) + (row[r] as number) * t;
    }
  }
  // Gaussian elimination with partial pivoting; three unknowns, so this stays readable.
  const aug = m.map((row, i) => [...(row as number[]), rhs[i] as number]);
  for (let col = 0; col < 3; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < 3; r += 1) {
      if (Math.abs(((aug[r] as number[])[col]) as number) > Math.abs(((aug[pivot] as number[])[col]) as number)) pivot = r;
    }
    const pv = ((aug[pivot] as number[])[col]) as number;
    if (Math.abs(pv) < 1e-12) return null;
    [aug[col], aug[pivot]] = [aug[pivot] as number[], aug[col] as number[]];
    const prow = aug[col] as number[];
    for (let r = 0; r < 3; r += 1) {
      if (r === col) continue;
      const row = aug[r] as number[];
      const factor = (row[col] as number) / (prow[col] as number);
      for (let c = col; c < 4; c += 1) row[c] = (row[c] as number) - factor * (prow[c] as number);
    }
  }
  const out = [0, 1, 2].map((i) => (((aug[i] as number[])[3]) as number) / (((aug[i] as number[])[i]) as number));
  return out.every(Number.isFinite) ? { a: out[0] as number, b: out[1] as number, e: out[2] as number } : null;
}

/**
 * Fit the bars to the frozen sequence.
 *
 * The spacing is irregular, so only one alignment of the sequence fits what the camera sees
 * — which fixes the scale and says the drawing in front of the lens is the right one.
 * Fitted on one face, then used to number the bars of both.
 */
function fitModel(seen: Seen[]): Model | null {
  const ts = seen.map((v) => v.t);
  if (ts.length < MIN_BARS) return null;
  let best: Model | null = null;
  let bestSs = Infinity;
  for (let offset = 0; offset < CENTRE_PITCHES_MM.length; offset += 1) {
    const ds = ts.map((_, i) => cumulativeMm(offset, i));
    const fit = solve(ds, ts);
    if (!fit) continue;
    const model: Model = { offset, ...fit, error: 0 };
    let ss = 0;
    for (let i = 0; i < ts.length; i += 1) ss += ((ts[i] as number) - predict(model, i)) ** 2;
    if (ss < bestSs && localScale(model, 0) > 0) {
      bestSs = ss;
      best = { ...model, error: gapError(ts, model) };
    }
  }
  return best;
}

/**
 * How badly the spacing matches, measured gap by gap.
 *
 * Not the residual of the fitted positions: least squares spreads that around until almost
 * anything looks passable. What identifies this band is the *pattern* of its gaps — wide,
 * narrow, wide — so each gap is compared with the gap the sequence predicts there, as a
 * fraction of it. Evenly spaced stripes cannot do well on that however they are aligned.
 */
function gapError(ts: number[], model: Model): number {
  let ss = 0;
  let n = 0;
  for (let i = 1; i < ts.length; i += 1) {
    const seen = (ts[i] as number) - (ts[i - 1] as number);
    const want = predict(model, i) - predict(model, i - 1);
    if (!(want > 0)) return Infinity;
    ss += ((seen - want) / want) ** 2;
    n += 1;
  }
  return n ? Math.sqrt(ss / n) : Infinity;
}

/**
 * How far the bars may sit from where the sequence says, before this is not our band.
 *
 * The spacing is irregular by design, so only the real drawing fits it. Anything else
 * striped — the DataMatrix beside it, a barcode, ruled artwork, a radiator in shot — fits
 * badly at every alignment. Without this check the measurement reads those happily and
 * returns a confident slip for something that is not a seal band at all.
 */
const MAX_FIT_ERROR = 0.08;


/**
 * Put a bar number on each crossing, by where it falls rather than by how many came before.
 *
 * A bar read twice, or one missed entirely, would shift everything after it if the bars were
 * simply counted off in order. Matching each crossing to the position the sequence predicts
 * keeps the rest of the band unaffected.
 */
function numberBars(items: Seen[], model: Model, reach: number): Map<number, Seen> {
  const out = new Map<number, Seen>();
  const held = new Map<number, number>();
  for (const item of items) {
    const position = item.t;
    let bestK = 0;
    let bestGap = Infinity;
    for (let k = -reach; k <= reach; k += 1) {
      const gap = Math.abs(position - predict(model, k));
      if (gap < bestGap) {
        bestGap = gap;
        bestK = k;
      }
    }
    if (bestGap > localScale(model, bestK) * MEAN_PITCH_MM * 0.5) continue;
    const kept = held.get(bestK);
    if (kept === undefined || bestGap < kept) {
      held.set(bestK, bestGap);
      out.set(bestK, item);
    }
  }
  return out;
}

/**
 * Fit again now that each bar has a number.
 *
 * The first fit has to assume the bars it found are consecutive, because that is all it
 * knows. One bar missed at an end — a fragment dropped, an edge out of frame — and every
 * distance after it is wrong, which under perspective is exactly where the fit is most
 * delicate. Once the bars are numbered, the distances are known, so the fit is worth doing
 * once more against them.
 */
function refit(model: Model, seen: Seen[], reach: number): Model {
  const numbered = numberBars(seen, model, reach);
  if (numbered.size < MIN_BARS) return model;
  const ds: number[] = [];
  const ts: number[] = [];
  for (const [k, item] of numbered) {
    ds.push(cumulativeMm(model.offset, k));
    ts.push(item.t);
  }
  const fit = solve(ds, ts);
  if (!fit) return model;
  // The match is scored again on the refitted model: the first score was measured against a
  // fit that had to assume the bars were consecutive, so it was the weaker of the two.
  const next: Model = { offset: model.offset, ...fit, error: 0 };
  const scored: Model = { ...next, error: gapError(ts, next) };
  return localScale(scored, 0) > 0 ? scored : model;
}

/**
 * How many bars out of step the two faces may be taken to be.
 *
 * A re-seal moves the flap by a fraction of a millimetre to a couple of millimetres, which
 * is a bar or two. The allowance beyond that is for a face whose end bars fell outside the
 * frame, not for a slip: a reading that needs more than this is not a seal, it is a misread,
 * and it should fail rather than return a confident number.
 */
const MAX_SHIFT = 3;

/**
 * Line up the two faces bar for bar.
 *
 * Tries each whole-bar shift and keeps the one where the bars agree with each other, not the
 * one where they are closest: pairing by proximity breaks down exactly when the slip
 * approaches one bar pitch. The spacing is irregular so only the true alignment is
 * consistent — but it is a fifteen-bar sequence that then repeats, so a slip of a whole
 * cycle (about 26 mm) would look identical. That is why the search is bounded: 26 mm is not
 * a re-sealed flap, it is a different part of the band. Where two shifts explain the bars
 * equally well, the smaller movement wins.
 */
function pairFaces(near: Map<number, Seen>, far: Map<number, Seen>): Pair[] | null {
  const tried: Array<{ pairs: Pair[]; spread: number; size: number }> = [];
  for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift += 1) {
    const pairs: Pair[] = [];
    for (const [k, item] of near) {
      const other = far.get(k + shift);
      if (other) pairs.push({ near: item.line, far: other.line, slip: item.t - other.t, k });
    }
    if (pairs.length < MIN_BARS) continue;
    const mid = median(pairs.map((v) => v.slip));
    tried.push({ pairs, spread: median(pairs.map((v) => Math.abs(v.slip - mid))), size: Math.abs(mid) });
  }
  if (tried.length === 0) return null;
  const tightest = Math.min(...tried.map((t) => t.spread));
  const close = tried.filter((t) => t.spread <= Math.max(tightest * 1.5, tightest + 0.5));
  close.sort((a, b) => a.size - b.size);
  return (close[0] as { pairs: Pair[] }).pairs;
}

export interface Pair { near: Line; far: Line; slip: number; k: number }


/**
 * Settle the fold line and the slip together.
 *
 * The two halves of a bar are not collinear — they meet at an angle — so extending them to
 * the wrong line puts their crossings in different places and invents a slip that is not
 * there. Where the fold sits is therefore part of the measurement, not something to assume,
 * and it cannot be read off one bar: moving the line sideways changes every square bar's
 * reading by the same amount, so a wrong line and a real slip look alike.
 *
 * The leaning bars are what separate them. Their halves meet at a different angle, so a
 * misplaced line moves them by a different amount, and only the true line has every bar
 * agreeing on one figure. This searches for that line — the one that makes the bars agree.
 * It is the reason a few bars lean.
 */
function settleFold(pairs: Pair[], start: Fold, perMm: (k: number) => number): Fold {
  if (Math.abs(start.dx) < 1e-6) return start;
  const asFold = (m: number, n: number): Fold => {
    const len = Math.hypot(1, n);
    return { x: 0, y: m, dx: 1 / len, dy: n / len };
  };
  const disagreement = (m: number, n: number): number => {
    const fold = asFold(m, n);
    const slips: number[] = [];
    for (const pair of pairs) {
      const a = crossing(pair.near, fold);
      const b = crossing(pair.far, fold);
      const scale = perMm(pair.k);
      if (a !== null && b !== null && scale > 0) slips.push((a - b) / scale);
    }
    if (slips.length < MIN_BARS) return Infinity;
    const mid = median(slips);
    return median(slips.map((v) => Math.abs(v - mid)));
  };

  let n = start.dy / start.dx;
  let m = start.y - n * start.x;
  let best = disagreement(m, n);
  if (!Number.isFinite(best)) return start;
  for (let stepM = 4, stepN = 0.02; stepM > 0.02; stepM /= 2, stepN /= 2) {
    for (let round = 0; round < 24; round += 1) {
      let moved = false;
      for (const [dm, dn] of [[stepM, 0], [-stepM, 0], [0, stepN], [0, -stepN]] as const) {
        const score = disagreement(m + dm, n + dn);
        if (score < best - 1e-9) {
          best = score;
          m += dm;
          n += dn;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  return asFold(m, n);
}

/** Read the slip from one greyscale frame. */
export function measure(pixels: Uint8ClampedArray, width: number, height: number): Measurement {
  if (pixels.length !== width * height) return { ok: false, reason: 'That frame is the wrong size.' };
  const cut = otsu(pixels);
  // The corner markers first: they say whether this is our band at all, and where the fold
  // runs, neither of which the bars can answer on a label lying flat.
  // Finding fewer than four is not a failure: a pack folded hard away hides the far face's
  // pair, and the bars can still be read by where they bend. The markers help where they
  // are found and are never in the way where they are not.
  const markers = findMarkers(pixels, width, height, cut);

  const { tracks, pitch, top, bottom } = traceBars(pixels, width, height, cut);
  const saw = (stage: Saw['stage'], near = 0, far = 0): Saw =>
    ({ markers: markers.length, tracks: tracks.length, near, far, stage });
  if (tracks.length < MIN_BARS) {
    return { ok: false, markers, saw: saw('no-bars'),
             reason: 'Hold the whole band in the frame, with the bars upright.' };
  }
  // A first guess at scale, only to size the crease allowance we skip over.
  const dead = Math.max(2, (pitch / MEAN_PITCH_MM) * DEAD_MM);

  // A flat label's bars run straight through, so there is no bend to find the fold by. The
  // markers give it outright, and for a flat band exactly.
  /**
   * Where the fold might be, best guess first.
   *
   * There is no reliable way to tell a flat label from a folded one before reading it. A
   * fold about an axis that keeps the bars pointing the same way shows no bend at all, so
   * looking for one misclassifies exactly the case it is meant to catch. Instead each
   * candidate is tried and the first that yields a reading wins — which can only do better
   * than any one of them alone, and costs a second pass on the frames that fail.
   */
  const marked = foldFromMarkers(markers);
  const candidates: Fold[] = [];
  if (marked) candidates.push(foldThrough(marked));
  const kinked = findFold(tracks, dead, top, bottom);
  if (kinked) candidates.push(kinked);
  const paired = foldFromPair(markers, tracks);
  if (paired) candidates.push(paired);
  const across = foldAcrossBars(tracks);
  if (across) candidates.push(across);
  if (candidates.length === 0) {
    return { ok: false, markers, saw: saw('no-fold'),
             reason: 'Could not find the fold across the band. Get all four corner markers in shot.' };
  }

  let furthest: Measurement | null = null;
  for (const fold of candidates) {
    const attempt = readAt(fold, { pixels, tracks, markers, dead, pitch, saw, marked: marked !== null });
    if (attempt.ok) return attempt;
    if (!furthest || REACH[attempt.saw?.stage ?? 'no-bars'] > REACH[furthest.saw?.stage ?? 'no-bars']) {
      furthest = attempt;
    }
  }
  return furthest as Measurement;
}

/** How far through the reading each step is, so the best attempt can be reported. */
const REACH: Record<NonNullable<Measurement['saw']>['stage'], number> = {
  'no-bars': 0, 'no-fold': 1, 'one-side': 2, 'lopsided': 3, 'not-a-band': 4,
  'no-scale': 5, 'no-pairing': 6, read: 7,
};

interface Attempt {
  pixels: Uint8ClampedArray;
  tracks: Track[];
  markers: Marker[];
  dead: number;
  pitch: number;
  saw: (stage: Saw['stage'], near?: number, far?: number) => Saw;
  marked: boolean;
}

/** The reading, given one candidate for where the fold runs. */
function readAt(fold: Fold, ctx: Attempt): Measurement {
  const { tracks, markers, dead, saw, marked } = ctx;

  const { near, far, squash } = crossings(tracks, fold, dead, ctx.pitch);
  if (near.length < MIN_BARS || far.length < MIN_BARS) {
    return { ok: false, markers, saw: saw('one-side', near.length, far.length),
             reason: 'Both sides of the band need to be in shot. Move back a little.' };
  }
  // One face seen almost edge-on carries too little to fit a line through. Say so rather
  // than extrapolate from a sliver: a wrong number here reads as a pack that was opened.
  if (squash < MIN_SQUASH) {
    return { ok: false, markers, saw: saw('lopsided', near.length, far.length),
             reason: 'Turn the pack so both sides of the band face the camera more evenly.' };
  }
  const model = fitModel(near.length >= far.length ? near : far);
  if (!model) {
    return { ok: false, markers, saw: saw('no-scale', near.length, far.length),
             reason: 'Could not work out the scale of the band.' };
  }
  // With the markers found, this is our band by presence and the spacing gate is not needed
  // — it is a statistic, and a tight one. It stays as the only check when no markers were
  // seen at all, which is a frame where something striped is being read on trust.
  if (markers.length < 3 && !(model.error <= MAX_FIT_ERROR)) {
    return { ok: false, fitError: model.error, markers, saw: saw('not-a-band', near.length, far.length),
             reason: "That doesn't look like a seal band. Point the camera at the band across the opening." };
  }
  const reach = Math.max(near.length, far.length) + MAX_SHIFT;
  const settledModel = refit(model, near.length >= far.length ? near : far, reach);
  const perMm = (k: number) => localScale(settledModel, k);
  const pairs = pairFaces(numberBars(near, settledModel, reach), numberBars(far, settledModel, reach));
  if (!pairs) {
    return { ok: false, markers, saw: saw('no-pairing', near.length, far.length),
             reason: 'Could not line the two halves up. Steady the camera.' };
  }

  const settled = settleFold(pairs, fold, perMm);
  // Each bar converts with the scale where it sits: under perspective they differ.
  const slips = pairs
    .map((pair) => {
      const a = crossing(pair.near, settled);
      const b = crossing(pair.far, settled);
      const scale = perMm(pair.k);
      return a === null || b === null || !(scale > 0) ? null : (a - b) / scale;
    })
    .filter((v): v is number => v !== null);
  if (slips.length < MIN_BARS) {
    return { ok: false, markers, saw: saw('no-pairing', near.length, far.length),
             reason: 'Could not line the two halves up. Steady the camera.' };
  }
  const pxPerMm = perMm(median(pairs.map((pair) => pair.k)));
  const slipMm = median(slips);
  const spreadMm = median(slips.map((s) => Math.abs(s - slipMm)));
  return { ok: true, slipMm, spreadMm, bars: slips.length, pxPerMm, fold: settled,
           fitError: model.error, markers, foldFromMarkers: marked,
           saw: saw('read', near.length, far.length) };
}
