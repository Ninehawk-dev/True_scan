import { describe, expect, it } from 'vitest';
import { assessColourGrids, MIN_CELL_PX } from './colourGuide';

const SIZE = 640;
const INKS: Array<[number, number, number]> = [
  [200, 50, 60], // red as a phone sees magenta + yellow
  [40, 150, 90], // green
  [55, 60, 140], // blue
];

/** A white frame with a colour-matrix SecureCode drawn upright: `cell` px per grid cell, top-left at (x0, y0). */
function frame(cell: number, x0 = 100, y0 = 100, inks = INKS): Uint8ClampedArray {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(235);
  const paint = (x: number, y: number, w: number, h: number, rgb: [number, number, number]) => {
    for (let yy = Math.max(0, Math.round(y)); yy < Math.min(SIZE, Math.round(y + h)); yy++) {
      for (let xx = Math.max(0, Math.round(x)); xx < Math.min(SIZE, Math.round(x + w)); xx++) {
        const o = (yy * SIZE + xx) * 4;
        data[o] = rgb[0];
        data[o + 1] = rgb[1];
        data[o + 2] = rgb[2];
      }
    }
  };
  let n = 0;
  const grid = (gx: number, gy: number, cols: number, rows: number) => {
    paint(gx, gy, cols * cell, rows * cell, [15, 15, 15]); // black border block
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        const ink = inks[(n++ * 7 + r) % inks.length] ?? [0, 0, 0];
        paint(gx + c * cell, gy + r * cell, cell, cell, ink);
      }
    }
  };
  grid(x0, y0, 18, 8); // top grid
  grid(x0 + 19.2 * cell, y0 + 9.2 * cell, 8, 18); // right grid, turned
  paint(x0, y0 + 9.2 * cell, 18 * cell, 18 * cell, [150, 145, 150]); // the pattern: greyish, never solid ink
  return data;
}

describe('finding a colour-matrix SecureCode by its colours', () => {
  it('is ready when the grids are in view at a readable size', () => {
    const guide = assessColourGrids(frame(12), SIZE, SIZE * 1.5);
    expect(guide.kind).toBe('ok');
    if (guide.kind === 'ok') expect(guide.codePx).toBeGreaterThan(MIN_CELL_PX * 27);
  });

  it('asks to come closer when the cells are too small', () => {
    expect(assessColourGrids(frame(4), SIZE, SIZE).kind).toBe('too_far');
  });

  it('asks to move back when the label overflows the frame', () => {
    expect(assessColourGrids(frame(22, 5, 5), SIZE, SIZE).kind).toBe('too_close');
  });

  it('asks to fit the whole label when it runs off the edge', () => {
    expect(assessColourGrids(frame(14, 380, 380), SIZE, SIZE).kind).toBe('partial');
  });

  it('ignores a frame with no solid ink, or only one colour', () => {
    expect(assessColourGrids(new Uint8ClampedArray(SIZE * SIZE * 4).fill(235), SIZE, SIZE).kind).toBe('none');
    const greyCopy = frame(12, 100, 100, [[120, 120, 120], [150, 150, 150], [70, 70, 70]]);
    expect(assessColourGrids(greyCopy, SIZE, SIZE).kind).toBe('none');
    const allRed = frame(12, 100, 100, [[200, 50, 60]]);
    expect(assessColourGrids(allRed, SIZE, SIZE).kind).toBe('none');
  });
});
