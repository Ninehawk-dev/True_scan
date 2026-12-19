import type { Box } from './colourGuide';

/**
 * How sharp the colour label is in a picture, comparable between pictures taken at different distances,
 * zoom levels and light. The grids' area is resampled to the same number of pixels per grid cell
 * whatever its size in the picture, and the edge energy is divided by the contrast, so a label that is
 * only bigger (an empty digital zoom) or only brighter (the torch) does not score higher; only one that
 * shows more real detail does. Used to rank pictures of the same label, not as an absolute limit: the
 * engine judges the photo it receives against the pattern's own reference.
 */

/** The grids span 25.2 cells along their long side (two 18-cell grids side by side, less borders). */
const GRID_CELLS = 25.2;
/** Cells are compared at this many px each. */
export const SAMPLE_CELL_PX = 8;
const SAMPLE_SIDE = Math.round(GRID_CELLS * SAMPLE_CELL_PX);

function luma(data: Uint8ClampedArray, o: number): number {
  return 0.299 * (data[o] ?? 0) + 0.587 * (data[o + 1] ?? 0) + 0.114 * (data[o + 2] ?? 0);
}

/** Grey levels of the box resampled (bilinear) to SAMPLE_SIDE² px. */
function resampleBox(data: Uint8ClampedArray, size: number, box: Box): Float32Array {
  const out = new Float32Array(SAMPLE_SIDE * SAMPLE_SIDE);
  const side = Math.max(box.x1 - box.x0, box.y1 - box.y0);
  const cx = (box.x0 + box.x1) / 2;
  const cy = (box.y0 + box.y1) / 2;
  const x0 = cx - side / 2;
  const y0 = cy - side / 2;
  const step = side / SAMPLE_SIDE;
  const at = (x: number, y: number) => {
    const xi = Math.min(Math.max(x, 0), size - 1);
    const yi = Math.min(Math.max(y, 0), size - 1);
    return luma(data, (yi * size + xi) * 4);
  };
  for (let j = 0; j < SAMPLE_SIDE; j++) {
    const y = y0 + (j + 0.5) * step - 0.5;
    const yf = Math.floor(y);
    const fy = y - yf;
    for (let i = 0; i < SAMPLE_SIDE; i++) {
      const x = x0 + (i + 0.5) * step - 0.5;
      const xf = Math.floor(x);
      const fx = x - xf;
      const top = at(xf, yf) * (1 - fx) + at(xf + 1, yf) * fx;
      const bottom = at(xf, yf + 1) * (1 - fx) + at(xf + 1, yf + 1) * fx;
      out[j * SAMPLE_SIDE + i] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/** Edge energy over contrast of the grids at `box` (canvas px of an RGBA `size`² picture); 0 when flat. */
export function labelSharpness(data: Uint8ClampedArray, size: number, box: Box): number {
  const g = resampleBox(data, size, box);
  const n = SAMPLE_SIDE;
  let sum = 0;
  let squares = 0;
  for (let k = 0; k < g.length; k++) {
    const v = g[k] ?? 0;
    sum += v;
    squares += v * v;
  }
  const mean = sum / g.length;
  const variance = squares / g.length - mean * mean;
  if (variance < 1) return 0;
  let energy = 0;
  let count = 0;
  for (let y = 1; y < n - 1; y++) {
    for (let x = 1; x < n - 1; x++) {
      const k = y * n + x;
      const gx = (g[k + 1] ?? 0) - (g[k - 1] ?? 0);
      const gy = (g[k + n] ?? 0) - (g[k - n] ?? 0);
      energy += gx * gx + gy * gy;
      count++;
    }
  }
  return energy / count / variance;
}

/** Mean brightness (0-255) inside `box`. */
export function boxBrightness(data: Uint8ClampedArray, size: number, box: Box): number {
  let sum = 0;
  let count = 0;
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(size, Math.ceil(box.y1)); y += 2) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(size, Math.ceil(box.x1)); x += 2) {
      sum += luma(data, (y * size + x) * 4);
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}
