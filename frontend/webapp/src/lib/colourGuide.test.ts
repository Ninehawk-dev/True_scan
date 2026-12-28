import { describe, expect, it } from 'vitest';
import { locateColourLabel, MIN_CELL_PX } from './colourGuide';

const SIZE = 640;
type Rgb = [number, number, number];
const INKS: Rgb[] = [
  [200, 50, 60], // red as a phone sees magenta + yellow
  [40, 150, 90], // green
  [55, 60, 140], // blue
];
const PAPER: Rgb = [235, 235, 235];

const guideOf = (...frame: Parameters<typeof locateColourLabel>) => locateColourLabel(...frame).guide;

/** A tiny deterministic random source, so every run draws the same frame. */
function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

interface FrameOptions {
  inks?: Rgb[];
  paper?: Rgb;
  /** Paints the pattern between the grids; default a flat grey. */
  pattern?: (paint: Painter, x: number, y: number, side: number) => void;
  /** Classic label: half the grid cells are bare paper, the rest dark hues. */
  classic?: boolean;
  /** Applied to every pixel last: what the print and the camera did to the colours. */
  look?: (rgb: Rgb) => Rgb;
}

type Painter = (x: number, y: number, w: number, h: number, rgb: Rgb) => void;

function blankFrame(paper: Rgb = PAPER): Uint8ClampedArray {
  const data = new Uint8ClampedArray(SIZE * SIZE * 4);
  for (let i = 0; i < SIZE * SIZE; i++) data.set([...paper, 255], i * 4);
  return data;
}

function painterFor(data: Uint8ClampedArray): Painter {
  return (x, y, w, h, rgb) => {
    for (let yy = Math.max(0, Math.round(y)); yy < Math.min(SIZE, Math.round(y + h)); yy++) {
      for (let xx = Math.max(0, Math.round(x)); xx < Math.min(SIZE, Math.round(x + w)); xx++) {
        data.set(rgb, (yy * SIZE + xx) * 4);
      }
    }
  };
}

/** Draws a colour-matrix SecureCode upright: `cell` px per grid cell, top-left at (x0, y0). */
function drawLabel(data: Uint8ClampedArray, cell: number, x0: number, y0: number, options: FrameOptions = {}) {
  const paint = painterFor(data);
  const inks = options.inks ?? INKS;
  const next = random(7);
  let n = 0;
  const grid = (gx: number, gy: number, cols: number, rows: number) => {
    paint(gx, gy, cols * cell, rows * cell, [15, 15, 15]); // black border block
    for (let r = 1; r < rows - 1; r++) {
      for (let c = 1; c < cols - 1; c++) {
        let ink = inks[(n++ * 7 + r) % inks.length] ?? [0, 0, 0];
        if (options.classic) {
          const hue = Math.floor(next() * 3);
          ink = next() < 0.5 ? (options.paper ?? PAPER) : hue === 0 ? [104, 12, 20] : hue === 1 ? [12, 90, 30] : [20, 24, 104];
        }
        paint(gx + c * cell, gy + r * cell, cell, cell, ink);
      }
    }
  };
  grid(x0, y0, 18, 8); // top grid
  grid(x0 + 19.2 * cell, y0 + 9.2 * cell, 8, 18); // right grid, turned
  if (options.pattern) options.pattern(paint, x0, y0 + 9.2 * cell, 18 * cell);
  else paint(x0, y0 + 9.2 * cell, 18 * cell, 18 * cell, [150, 145, 150]); // the pattern: greyish
}

function frame(cell: number, x0 = 100, y0 = 100, options: FrameOptions = {}): Uint8ClampedArray {
  const data = blankFrame(options.paper);
  drawLabel(data, cell, x0, y0, options);
  if (options.look) {
    for (let o = 0; o < data.length; o += 4) {
      const [r, g, b] = options.look([data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0]);
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
    }
  }
  return data;
}

/** The frame turned about its middle, paper filling the corners. */
function rotated(data: Uint8ClampedArray, degrees: number): Uint8ClampedArray {
  const out = blankFrame();
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  const mid = SIZE / 2;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const sx = Math.round(mid + (x - mid) * cos + (y - mid) * sin);
      const sy = Math.round(mid - (x - mid) * sin + (y - mid) * cos);
      if (sx < 0 || sy < 0 || sx >= SIZE || sy >= SIZE) continue;
      const from = (sy * SIZE + sx) * 4;
      out.set(data.subarray(from, from + 4), (y * SIZE + x) * 4);
    }
  }
  return out;
}

/** An office print under warm light: colours faded toward grey, black lifted, paper tinted. */
const dullWarm = (rgb: Rgb): Rgb => {
  const grey = (rgb[0] + rgb[1] + rgb[2]) / 3;
  const faded = rgb.map((v) => grey + 0.4 * (v - grey));
  const lifted = faded.map((v) => 90 + v * (1 - 90 / 255));
  return [lifted[0]! * 1.0, lifted[1]! * 0.92, lifted[2]! * 0.8].map(Math.round) as Rgb;
};

/** A colour printer lays grey down as speckled colour: the pattern picks up colour noise. */
const speckledPattern = (paint: Painter, x: number, y: number, side: number) => {
  const next = random(11);
  for (let yy = 0; yy < side; yy += 2) {
    for (let xx = 0; xx < side; xx += 2) {
      const dark = next() < 0.5;
      const base = dark ? 60 : 170;
      const tint = (): number => Math.round(base + (next() - 0.5) * 120);
      paint(x + xx, y + yy, 2, 2, [tint(), tint(), tint()]);
    }
  }
};

describe('finding a colour-matrix SecureCode by its colours', () => {
  it('is ready when the grids are in view at a readable size, and knows where they are', () => {
    const found = locateColourLabel(frame(12), SIZE, SIZE * 1.5);
    expect(found.guide.kind).toBe('ok');
    if (found.guide.kind === 'ok') expect(found.guide.codePx).toBeGreaterThan(MIN_CELL_PX * 27);
    expect(found.cellPx).toBeGreaterThan(10);
    expect(found.cellPx).toBeLessThan(14);
    // The coloured cells start one cell inside the top grid's border.
    expect(found.box?.x0).toBeGreaterThanOrEqual(100);
    expect(found.box?.x0).toBeLessThanOrEqual(100 + 2 * 12);
    expect(found.box?.y1).toBeLessThanOrEqual(100 + 27.2 * 12);
  });

  it('measures the same size whichever way the label is turned', () => {
    const upright = locateColourLabel(frame(8, 200, 200), SIZE, SIZE * 1.5);
    for (const degrees of [5, 10, 20, 90]) {
      const turned = locateColourLabel(rotated(frame(8, 200, 200), degrees), SIZE, SIZE * 1.5);
      expect(turned.guide.kind).toBe('ok');
      expect(Math.abs(turned.cellPx / upright.cellPx - 1)).toBeLessThan(0.05);
      const { square } = turned;
      expect(square && square.x1 - square.x0).toBeCloseTo(turned.cellPx * 25.2);
    }
  });

  it('asks to come closer when the cells are too small', () => {
    expect(guideOf(frame(4), SIZE, SIZE).kind).toBe('too_far');
  });

  it('asks to move back when the label overflows the frame', () => {
    expect(guideOf(frame(23, 5, 5), SIZE, SIZE).kind).toBe('too_close');
  });

  it('asks to fit the whole label when it runs off the edge', () => {
    expect(guideOf(frame(14, 380, 380), SIZE, SIZE).kind).toBe('partial');
  });

  it('reads a dull print under warm light', () => {
    expect(guideOf(frame(10, 120, 120, { look: dullWarm }), SIZE, SIZE * 2).kind).toBe('ok');
  });

  it('is not thrown by a pattern printed in speckled colour', () => {
    const found = locateColourLabel(frame(10, 120, 120, { pattern: speckledPattern }), SIZE, SIZE * 2);
    expect(found.guide.kind).toBe('ok');
    expect(found.cellPx).toBeGreaterThan(8);
    expect(found.cellPx).toBeLessThan(12);
  });

  it('ignores a frame with no solid ink, or only one colour', () => {
    expect(guideOf(blankFrame(), SIZE, SIZE).kind).toBe('none');
    const greyCopy = frame(12, 100, 100, { inks: [[120, 120, 120], [150, 150, 150], [70, 70, 70]] });
    expect(guideOf(greyCopy, SIZE, SIZE).kind).toBe('none');
    const allRed = frame(12, 100, 100, { inks: [[200, 50, 60]] });
    expect(guideOf(allRed, SIZE, SIZE).kind).toBe('none');
  });

  it('sees no colour in a blank, noisy frame from a dim camera', () => {
    const data = blankFrame([128, 128, 128]);
    const next = random(3);
    for (let o = 0; o < data.length; o += 4) {
      for (let c = 0; c < 3; c++) data[o + c] = 118 + Math.round(next() * 22);
    }
    expect(guideOf(data, SIZE, SIZE).kind).toBe('none');
  });

  it('never takes a classic label, its DataMatrix modules printed in dark hues, for colour grids', () => {
    for (const cell of [8, 12]) {
      const { kind } = guideOf(frame(cell, 100, 100, { classic: true, pattern: speckledPattern }), SIZE, SIZE);
      expect(['none', 'partial']).toContain(kind);
    }
  });

  it('picks the whole label when another is cut off at the edge', () => {
    const data = blankFrame();
    drawLabel(data, 7, 60, 60);
    drawLabel(data, 7, 420, 470);
    const found = locateColourLabel(data, SIZE, SIZE * 2);
    expect(found.guide.kind).toBe('ok');
    expect(found.box?.x0).toBeLessThan(100);
  });
});
