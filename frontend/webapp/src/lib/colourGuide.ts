import type { CodeGuide } from './codeGuide';

/**
 * Colour-matrix SecureCodes (NH-C1) carry two red/green/blue grids instead of two DataMatrix codes,
 * so the DataMatrix guide never sees them. This finds them from the colours alone: solid red, green
 * and blue ink, all three present, packed into one area. It only decides when to take the photo; the
 * engine reads the grids and checks everything.
 */

/** Camera pixels per grid cell below which the engine's colour reading gets unreliable. */
export const MIN_CELL_PX = 5;

/** The whole SecureCode is 27.2 grid cells across (762 / 28 px in the label layout). */
const LABEL_CELLS = 762 / 28;
/** Coloured cells in both grids (2 x 6 x 16), and the share of each that still reads as solid ink. */
const COLOURED_CELLS = 192;
const CELL_FILL = 0.75;
/** Keep the whole SecureCode within this share of the captured frame. */
const MAX_LABEL_SHARE = 0.95;
/** Every n-th pixel in each direction is looked at. */
const STEP = 2;

/** Solid ink: bright enough, and its strongest channel well above its weakest. */
function inkClass(r: number, g: number, b: number): 0 | 1 | 2 | -1 {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 50 || (max - min) / max < 0.45) return -1;
  if (max === r) return 0;
  return max === g ? 1 : 2;
}

/**
 * Sizes of the separate inked areas, largest first, on a coarse grid of `cell` px squares. The two
 * grids' inked cells are about three cells apart on the label, so at one-cell resolution they are two
 * areas, each one solid.
 */
function inkAreas(data: Uint8ClampedArray, size: number, cell: number): number[] {
  const n = Math.ceil(size / cell);
  const occupied = new Uint8Array(n * n);
  for (let y = 0; y < size; y += STEP) {
    for (let x = 0; x < size; x += STEP) {
      const o = (y * size + x) * 4;
      if (inkClass(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0) >= 0) {
        occupied[Math.floor(y / cell) * n + Math.floor(x / cell)] = 1;
      }
    }
  }
  const sizes: number[] = [];
  const stack: number[] = [];
  for (let start = 0; start < occupied.length; start++) {
    if (occupied[start] !== 1) continue;
    occupied[start] = 2;
    stack.push(start);
    let count = 0;
    while (stack.length > 0) {
      const at = stack.pop() ?? 0;
      count++;
      const row = Math.floor(at / n);
      const col = at % n;
      for (const [dr, dc] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const r = row + dr;
        const c = col + dc;
        const next = r * n + c;
        if (r >= 0 && r < n && c >= 0 && c < n && occupied[next] === 1) {
          occupied[next] = 2;
          stack.push(next);
        }
      }
    }
    sizes.push(count);
  }
  return sizes.sort((a, b) => b - a);
}

/**
 * Where a colour-matrix SecureCode stands in a square RGBA frame.
 *
 * @param data     RGBA pixels of a `size` x `size` canvas
 * @param size     side of that canvas
 * @param cropPx   side of the camera region the canvas was scaled from
 * @returns        the same guide the DataMatrix check gives; `codePx` is the SecureCode's width in camera px
 */
export function assessColourGrids(data: Uint8ClampedArray, size: number, cropPx: number): CodeGuide {
  const counts = [0, 0, 0];
  let minX = size;
  let minY = size;
  let maxX = 0;
  let maxY = 0;
  let edge = 0;
  for (let y = 0; y < size; y += STEP) {
    for (let x = 0; x < size; x += STEP) {
      const o = (y * size + x) * 4;
      const ink = inkClass(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0);
      if (ink < 0) continue;
      counts[ink] = (counts[ink] ?? 0) + 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (x < size * 0.02 || y < size * 0.02 || x > size * 0.98 || y > size * 0.98) edge++;
    }
  }
  const [red = 0, green = 0, blue = 0] = counts;
  const total = red + green + blue;
  // Too little ink, or not all three inks in fair measure: not a colour grid (a red pack, a green leaf).
  if (total < 60 || Math.min(red, green, blue) < total * 0.15) return { kind: 'none' };

  // Rotation doesn't change area: the inked area gives the cell size at any angle.
  const area = total * STEP * STEP;
  const cellPx = Math.sqrt(area / (COLOURED_CELLS * CELL_FILL)) * (cropPx / size);
  const boxArea = Math.max(1, (maxX - minX + STEP) * (maxY - minY + STEP));
  // Colour scattered over the whole frame rather than packed into one label.
  if (area / boxArea < 0.06) return { kind: 'none' };
  if (edge > total * 0.03) return { kind: 'partial' };

  // Both grids must be in view: two inked areas of about the same size.
  const cellDecode = Math.sqrt(area / (COLOURED_CELLS * CELL_FILL));
  const areas = inkAreas(data, size, Math.max(STEP, Math.floor(cellDecode)));
  const inked = areas.reduce((sum, a) => sum + a, 0);
  const [first = 0, second = 0] = areas;
  if (second < inked * 0.25 || second < first * 0.5) return { kind: 'partial' };

  const codePx = Math.round(cellPx * LABEL_CELLS);
  if (cellPx < MIN_CELL_PX) return { kind: 'too_far', codePx };
  if (codePx > cropPx * MAX_LABEL_SHARE) return { kind: 'too_close', codePx };
  return { kind: 'ok', codePx };
}
