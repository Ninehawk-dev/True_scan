import { describe, expect, it } from 'vitest';
import type { Box } from './colourGuide';
import { boxBrightness, labelSharpness } from './labelSharpness';

const SIZE = 640;
const CELLS = 25.2;
const PALETTE: Array<[number, number, number]> = [
  [200, 40, 40],
  [40, 170, 60],
  [40, 60, 200],
  [30, 30, 30],
];

/** Random coloured cells on paper, `cellPx` px each, centred; returns the RGBA picture and the grids' box. */
function label(cellPx: number, seed = 7): { data: Uint8ClampedArray; box: Box } {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(235);
  const side = CELLS * cellPx;
  const x0 = (SIZE - side) / 2;
  let state = seed;
  const random = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
  const n = Math.ceil(CELLS);
  const colours = Array.from({ length: n * n }, () => PALETTE[Math.floor(random() * PALETTE.length)] ?? PALETTE[0]);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const cx = Math.floor((x - x0) / cellPx);
      const cy = Math.floor((y - x0) / cellPx);
      const o = (y * SIZE + x) * 4;
      data[o + 3] = 255;
      if (cx < 0 || cy < 0 || cx >= CELLS || cy >= CELLS) continue;
      const [r, g, b] = colours[cy * n + cx] ?? [0, 0, 0];
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
    }
  }
  return { data, box: { x0, y0: x0, x1: x0 + side, y1: x0 + side } };
}

/** A box blur of `radius` px, as an out-of-focus or shaken camera would give. */
function blur(data: Uint8ClampedArray, radius: number): Uint8ClampedArray {
  const pass = (src: Uint8ClampedArray, dx: number, dy: number) => {
    const out = new Uint8ClampedArray(src.length);
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        for (let c = 0; c < 4; c++) {
          let sum = 0;
          let count = 0;
          for (let k = -radius; k <= radius; k++) {
            const xx = x + k * dx;
            const yy = y + k * dy;
            if (xx < 0 || yy < 0 || xx >= SIZE || yy >= SIZE) continue;
            sum += src[(yy * SIZE + xx) * 4 + c] ?? 0;
            count++;
          }
          out[(y * SIZE + x) * 4 + c] = sum / count;
        }
      }
    }
    return out;
  };
  return pass(pass(data, 1, 0), 0, 1);
}

describe('label sharpness', () => {
  it('scores the same label alike whether it is small or large in the picture', () => {
    const small = label(8);
    const large = label(16);
    const a = labelSharpness(small.data, SIZE, small.box);
    const b = labelSharpness(large.data, SIZE, large.box);
    expect(b / a).toBeGreaterThan(0.8);
    expect(b / a).toBeLessThan(1.25);
  });

  it('scores a blurred label clearly lower', () => {
    const sharp = label(16);
    const soft = blur(sharp.data, 6);
    expect(labelSharpness(soft, SIZE, sharp.box)).toBeLessThan(0.6 * labelSharpness(sharp.data, SIZE, sharp.box));
  });

  it('does not score a label higher only because it is brighter', () => {
    const { data, box } = label(12);
    const dim = data.map((value, i) => (i % 4 === 3 ? value : value * 0.6));
    const ratio = labelSharpness(dim, SIZE, box) / labelSharpness(data, SIZE, box);
    expect(ratio).toBeGreaterThan(0.95);
    expect(ratio).toBeLessThan(1.05);
    expect(boxBrightness(dim, SIZE, box)).toBeLessThan(0.65 * boxBrightness(data, SIZE, box));
  });

  it('scores a blank picture zero', () => {
    const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(200);
    expect(labelSharpness(data, SIZE, { x0: 100, y0: 100, x1: 400, y1: 400 })).toBe(0);
  });
});
