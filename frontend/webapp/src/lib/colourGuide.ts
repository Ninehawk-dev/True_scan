import type { CodeGuide } from './codeGuide';

/**
 * Colour-matrix SecureCodes (NH-C1) carry two red/green/blue grids instead of two DataMatrix codes,
 * so the DataMatrix guide never sees them. This finds them from their colours, the way the engine's
 * reader judges colour: each frame is balanced on its own paper (real prints are dull and the light
 * is often warm), colour is measured in a brightness-free opponent plane, and red, green and blue
 * are told apart by hue. A grid is a compact patch where all three hues show and almost no bare
 * paper does; that keeps out a classic label, whose DataMatrix modules are printed in many dark hues
 * but are half bare paper. Two such patches of about the same size, side by side, are a SecureCode.
 * It only decides when (and where) to take the photo; the engine reads the grids and checks everything.
 */

/** Camera pixels per grid cell below which the engine's colour reading gets unreliable. */
export const MIN_CELL_PX = 5;

/** The whole SecureCode is 27.2 grid cells across (762 / 28 px in the label layout). */
const LABEL_CELLS = 762 / 28;
/** The two grids' coloured cells together span this many cells each way (27.2 less the borders). */
const GRID_SPAN_CELLS = 25.2;
/** Keep the whole SecureCode within this share of the captured frame. */
const MAX_LABEL_SHARE = 0.95;
/** Every n-th pixel in each direction is looked at. */
const STEP = 2;
/** Side of the coarse squares the frame is mapped in. */
const BLOCK = 4;
/** Paper white and black are these percentiles of each channel. */
const WHITE_PERCENTILE = 0.9;
const BLACK_PERCENTILE = 0.05;
/**
 * Black is held at or below this share of paper white. When little ink is in view (a label far away,
 * a blank frame) the darkest pixels are paper too, and stretching paper noise would invent colour.
 */
const MAX_BLACK = 0.4;
/** Black ink's channels stay within this share of each other, even under a coloured light. */
const NEUTRAL_SPREAD = 0.35;
/** A pixel is coloured at this distance from grey in the opponent plane (paper = 0, pure ink ~ 0.8). */
const CHROMA_MIN = 0.1;
/** A square is part of a coloured patch when this share of its pixels is coloured. */
const BLOCK_COLOURED = 0.5;
/** Each of red, green and blue must be at least this share of a grid's coloured pixels. */
const HUE_SHARE = 0.04;
/** Bare paper in a grid: bright and colourless. A DataMatrix is about half paper; a grid has none. */
const PAPER_BRIGHT = 0.75;
const PAPER_CHROMA = 0.1;
const MAX_PAPER_SHARE = 0.1;
/** A grid is ringed by its black border; a cluster of DataMatrix modules mostly by bare paper. */
const MAX_RING_PAPER = 0.4;
const MIN_GRID_BLOCKS = 16;
/** A grid is under 60% of the label; a patch longer than this share of the frame is something else. */
const MAX_PATCH_SHARE = 0.6;
/** Patches this close (a share of the largest one's length) belong to the same label. */
const GROUP_GAP = 0.5;
/** The grids together fill a square; a strip this much longer than wide is one grid, or a label cut off. */
const MAX_ASPECT = 1.5;
/** Directions a patch's extent is measured in, evenly over half a turn. */
const DIRECTIONS = Array.from({ length: 16 }, (_, k) => [Math.cos((k * Math.PI) / 16), Math.sin((k * Math.PI) / 16)] as const);

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ColourLabel {
  guide: CodeGuide;
  /** Where the two grids are, in canvas px (absent unless both grids were found). */
  box?: Box;
  /** The label's own size as an upright square in the same place: `box` grows when the label is turned, this doesn't. */
  square?: Box;
  /** Grid cell size in canvas px, whichever way the label is turned (0 unless both grids were found). */
  cellPx: number;
}

function percentile(histogram: Uint32Array, total: number, share: number): number {
  const target = total * share;
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value] ?? 0;
    if (seen >= target) return value;
  }
  return histogram.length - 1;
}

type Channels = [number, number, number];

/**
 * Paper white and black ink, each per channel, so a warm or dim frame is judged like a neutral one:
 * a coloured light tints the ink as much as the paper. White is a high percentile of each channel;
 * black is the average colour of the darkest near-neutral pixels (a strong ink, dark in only one or two
 * channels, isn't taken for black).
 */
function paperLevels(data: Uint8ClampedArray, size: number): { white: Channels; black: Channels } {
  const channels = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const grey = new Uint32Array(256);
  let total = 0;
  for (let y = 0; y < size; y += STEP) {
    for (let x = 0; x < size; x += STEP) {
      const o = (y * size + x) * 4;
      const r = data[o] ?? 0;
      const g = data[o + 1] ?? 0;
      const b = data[o + 2] ?? 0;
      channels[0]![r]!++;
      channels[1]![g]!++;
      channels[2]![b]!++;
      grey[Math.round((r + g + b) / 3)]!++;
      total++;
    }
  }
  const white = channels.map((h) => percentile(h, total, WHITE_PERCENTILE)) as Channels;
  const darkest = percentile(grey, total, BLACK_PERCENTILE);
  const sum: Channels = [0, 0, 0];
  let dark = 0;
  for (let y = 0; y < size; y += STEP) {
    for (let x = 0; x < size; x += STEP) {
      const o = (y * size + x) * 4;
      const r = data[o] ?? 0;
      const g = data[o + 1] ?? 0;
      const b = data[o + 2] ?? 0;
      // Black ink is dark in every channel; a strong ink is dark in one or two.
      if (Math.round((r + g + b) / 3) > darkest || Math.max(r, g, b) - Math.min(r, g, b) > NEUTRAL_SPREAD * Math.max(r, g, b) + 8) continue;
      sum[0] += r;
      sum[1] += g;
      sum[2] += b;
      dark++;
    }
  }
  const black = sum.map((s, c) => Math.min(dark > 0 ? s / dark : darkest, MAX_BLACK * (white[c] ?? 255))) as Channels;
  return { white, black };
}

interface Patch {
  blocks: number;
  coloured: number;
  samples: number;
  paper: number;
  /** Samples, and bare-paper samples, in the squares just outside the patch. */
  ringSamples: number;
  ringPaper: number;
  hues: [number, number, number];
  bx0: number;
  by0: number;
  bx1: number;
  by1: number;
  /** The patch's nearest and farthest square along each of DIRECTIONS, in squares. */
  extent: Array<[number, number]>;
}

/** Coloured patches of the frame, on a map of BLOCK px squares. */
function colourPatches(data: Uint8ClampedArray, size: number): Patch[] {
  const { white, black } = paperLevels(data, size);
  const span = white.map((w, c) => Math.max(w - (black[c] ?? 0), 10));
  const n = Math.ceil(size / BLOCK);
  const coloured = new Uint16Array(n * n);
  const samples = new Uint16Array(n * n);
  const paper = new Uint16Array(n * n);
  const hues = [new Uint16Array(n * n), new Uint16Array(n * n), new Uint16Array(n * n)];

  for (let y = 0; y < size; y += STEP) {
    for (let x = 0; x < size; x += STEP) {
      const o = (y * size + x) * 4;
      const r = ((data[o] ?? 0) - black[0]) / (span[0] ?? 1);
      const g = ((data[o + 1] ?? 0) - black[1]) / (span[1] ?? 1);
      const b = ((data[o + 2] ?? 0) - black[2]) / (span[2] ?? 1);
      const a = (r - g) / Math.SQRT2;
      const c = (r + g - 2 * b) / Math.sqrt(6);
      const chroma2 = a * a + c * c;
      const cell = Math.floor(y / BLOCK) * n + Math.floor(x / BLOCK);
      samples[cell]!++;
      if (chroma2 >= CHROMA_MIN * CHROMA_MIN) {
        coloured[cell]!++;
        // Nearest of the hue centres 30, 150 and 270 degrees: the sectors meet at 90, 210 and 330.
        let angle = (Math.atan2(c, a) * 180) / Math.PI;
        if (angle < 0) angle += 360;
        const sector = angle >= 90 && angle < 210 ? 1 : angle >= 210 && angle < 330 ? 2 : 0;
        hues[sector]![cell]!++;
      } else if ((r + g + b) / 3 > PAPER_BRIGHT && chroma2 < PAPER_CHROMA * PAPER_CHROMA) paper[cell]!++;
    }
  }

  const inPatch = new Uint8Array(n * n);
  for (let i = 0; i < n * n; i++) {
    if ((coloured[i] ?? 0) >= BLOCK_COLOURED * (samples[i] ?? 1) && (samples[i] ?? 0) > 0) inPatch[i] = 1;
  }

  const patches: Patch[] = [];
  const owner = new Int32Array(n * n).fill(-1);
  const stack: number[] = [];
  for (let start = 0; start < inPatch.length; start++) {
    if (inPatch[start] !== 1) continue;
    inPatch[start] = 2;
    stack.push(start);
    const patch: Patch = { blocks: 0, coloured: 0, samples: 0, paper: 0, ringSamples: 0, ringPaper: 0, hues: [0, 0, 0], bx0: n, by0: n, bx1: 0, by1: 0, extent: DIRECTIONS.map(() => [Infinity, -Infinity]) };
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      const row = Math.floor(at / n);
      const col = at % n;
      owner[at] = patches.length;
      patch.blocks++;
      patch.coloured += coloured[at] ?? 0;
      patch.samples += samples[at] ?? 0;
      patch.paper += paper[at] ?? 0;
      patch.hues[0] += hues[0]![at] ?? 0;
      patch.hues[1] += hues[1]![at] ?? 0;
      patch.hues[2] += hues[2]![at] ?? 0;
      patch.bx0 = Math.min(patch.bx0, col);
      patch.by0 = Math.min(patch.by0, row);
      patch.bx1 = Math.max(patch.bx1, col + 1);
      patch.by1 = Math.max(patch.by1, row + 1);
      DIRECTIONS.forEach(([dx, dy], k) => {
        const along = col * dx + row * dy;
        const reach = patch.extent[k]!;
        if (along < reach[0]) reach[0] = along;
        if (along > reach[1]) reach[1] = along;
      });
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const r = row + dr;
          const c = col + dc;
          const next = r * n + c;
          if (r >= 0 && r < n && c >= 0 && c < n && inPatch[next] === 1) {
            inPatch[next] = 2;
            stack.push(next);
          }
        }
      }
    }
    patches.push(patch);
  }

  // What surrounds each patch: a grid's coloured cells are ringed by its black border, while a
  // cluster of a DataMatrix's dark modules is ringed by its bare-paper modules.
  for (let i = 0; i < n * n; i++) {
    const id = owner[i] ?? -1;
    const patch = patches[id];
    if (!patch) continue;
    const row = Math.floor(i / n);
    const col = i % n;
    for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const r = row + dr;
      const c = col + dc;
      const next = r * n + c;
      if (r < 0 || r >= n || c < 0 || c >= n || owner[next] === id) continue;
      patch.ringSamples += samples[next] ?? 0;
      patch.ringPaper += paper[next] ?? 0;
    }
  }
  return patches;
}

/** Solid colour with hardly any bare paper: a grid, or a grid run together with the pattern beside it. */
function solid(patch: Patch, size: number): boolean {
  return (
    patch.blocks >= MIN_GRID_BLOCKS &&
    patch.paper <= MAX_PAPER_SHARE * patch.samples &&
    Math.max(patch.bx1 - patch.bx0, patch.by1 - patch.by0) * BLOCK <= MAX_PATCH_SHARE * size
  );
}

/** A solid patch that looks like a grid on its own: red, green and blue all show, inside a dark border. */
function gridLike(patch: Patch): boolean {
  return (
    patch.hues.every((count) => count >= HUE_SHARE * patch.coloured) &&
    patch.ringPaper <= MAX_RING_PAPER * patch.ringSamples
  );
}

const boxOf = (p: Patch): Box => ({ x0: p.bx0 * BLOCK, y0: p.by0 * BLOCK, x1: p.bx1 * BLOCK, y1: p.by1 * BLOCK });
const longSide = (b: Box) => Math.max(b.x1 - b.x0, b.y1 - b.y0);
const squareAround = (b: Box, side: number): Box => {
  const x0 = (b.x0 + b.x1 - side) / 2;
  const y0 = (b.y0 + b.y1 - side) / 2;
  return { x0, y0, x1: x0 + side, y1: y0 + side };
};
const gapBetween = (a: Box, b: Box) =>
  Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));
const union = (a: Box, b: Box): Box => ({
  x0: Math.min(a.x0, b.x0),
  y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1),
  y1: Math.max(a.y1, b.y1),
});

const joined = (a: Patch['extent'], b: Patch['extent']): Patch['extent'] =>
  a.map(([low, high], k) => [Math.min(low, b[k]![0]), Math.max(high, b[k]![1])]);
/**
 * Side of the label's square, in canvas px. Its two grids reach opposite corners, so its longest extent in
 * any direction is that square's diagonal, however the label is turned.
 */
const squareSide = (extent: Patch['extent']) => ((Math.max(...extent.map(([low, high]) => high - low)) + 1) * BLOCK) / Math.SQRT2;

interface LabelGroup {
  box: Box;
  side: number;
  patches: number;
  grids: number;
}

/**
 * Grid-like patches grouped into labels: each group starts at its largest patch and takes in every
 * patch within a fraction of that patch's length. A grid can merge with the pattern beside it (a
 * colour printer lays grey down as speckled colour), so the grids aren't matched by size; what counts
 * is that two or more patches together make the label's square.
 */
function labelGroups(solids: Patch[]): LabelGroup[] {
  const left = [...solids].sort((a, b) => b.blocks - a.blocks);
  const groups: LabelGroup[] = [];
  while (left.length > 0) {
    const seed = left.shift() as Patch;
    let box = boxOf(seed);
    let extent = seed.extent;
    const reach = GROUP_GAP * longSide(box);
    let patches = 1;
    let grids = Number(gridLike(seed));
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = left.length - 1; i >= 0; i--) {
        const other = left[i] as Patch;
        if (gapBetween(box, boxOf(other)) <= reach) {
          box = union(box, boxOf(other));
          extent = joined(extent, other.extent);
          patches++;
          grids += Number(gridLike(other));
          left.splice(i, 1);
          grew = true;
        }
      }
    }
    groups.push({ box, side: squareSide(extent), patches, grids });
  }
  return groups;
}

/**
 * Where a colour-matrix SecureCode stands in a square RGBA frame, and where its grids are.
 *
 * @param data     RGBA pixels of a `size` x `size` canvas
 * @param size     side of that canvas
 * @param cropPx   side of the camera region the canvas was scaled from
 */
export function locateColourLabel(data: Uint8ClampedArray, size: number, cropPx: number): ColourLabel {
  const solids = colourPatches(data, size).filter((patch) => solid(patch, size));
  if (!solids.some(gridLike)) return { guide: { kind: 'none' }, cellPx: 0 };

  // Of the labels in view, the largest whole one: two or more patches, one of them a grid on its
  // own. A lone patch is one grid, or a classic label's pattern (its DataMatrix codes are half paper).
  const edge = size * 0.02;
  const inside = (b: Box) => b.x0 >= edge && b.y0 >= edge && b.x1 <= size - edge && b.y1 <= size - edge;
  const square = (b: Box) => longSide(b) <= MAX_ASPECT * Math.min(b.x1 - b.x0, b.y1 - b.y0);
  const candidates = labelGroups(solids)
    .filter((g) => g.patches >= 2 && g.grids >= 1)
    .sort((a, b) => Number(inside(b.box) && square(b.box)) - Number(inside(a.box) && square(a.box)) || longSide(b.box) - longSide(a.box));
  const best = candidates[0];
  if (!best) return { guide: { kind: 'partial' }, cellPx: 0 };

  const box = best.box;
  // The coloured cells of both grids span the label's square, 25.2 cells a side.
  const cellPx = best.side / GRID_SPAN_CELLS;
  const upright = squareAround(box, best.side);
  if (!inside(box) || !square(box)) return { guide: { kind: 'partial' }, box, square: upright, cellPx };

  const cameraCell = cellPx * (cropPx / size);
  const codePx = Math.round(cameraCell * LABEL_CELLS);
  if (cameraCell < MIN_CELL_PX) return { guide: { kind: 'too_far', codePx }, box, square: upright, cellPx };
  if (codePx > cropPx * MAX_LABEL_SHARE) return { guide: { kind: 'too_close', codePx }, box, square: upright, cellPx };
  return { guide: { kind: 'ok', codePx }, box, square: upright, cellPx };
}
