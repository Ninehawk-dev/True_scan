import { describe, expect, it } from 'vitest';
import { centralSquare, cropAround, glareShare, inkOnEdge, LOCATE_PX, MAX_SENT_CELL_PX, sentScale } from './labelCrop';

describe('cutting the label out of a picture', () => {
  it('looks in the middle square, where the shopper aimed', () => {
    expect(centralSquare(4000, 3000)).toEqual({ sx: 500, sy: 0, side: 3000 });
    expect(centralSquare(1080, 1920)).toEqual({ sx: 0, sy: 420, side: 1080 });
  });

  it('cuts around the grids with a margin, in full-picture pixels', () => {
    // A 4000 x 3000 still: the middle square is 3000 px, so one locate px is 3000 / 640 picture px.
    const region = centralSquare(4000, 3000);
    const scale = region.side / LOCATE_PX;
    const crop = cropAround({ x0: 270, y0: 270, x1: 370, y1: 370 }, region, 4000, 3000);
    expect(crop.side).toBeCloseTo(100 * scale * 1.5);
    expect(crop.sx + crop.side / 2).toBeCloseTo(region.sx + 320 * scale);
    expect(crop.sy + crop.side / 2).toBeCloseTo(320 * scale);
  });

  it('keeps the cut inside the picture near an edge', () => {
    const crop = cropAround({ x0: 0, y0: 560, x1: 100, y1: 640 }, centralSquare(1000, 1000), 1000, 1000);
    expect(crop.sx).toBeGreaterThanOrEqual(0);
    expect(crop.sy + crop.side).toBeLessThanOrEqual(1000);
  });

  it('sees when the cut goes through the label, and not when only paper is on its edge', () => {
    const region = centralSquare(LOCATE_PX, LOCATE_PX);
    const data = new Uint8ClampedArray(LOCATE_PX * LOCATE_PX * 4).fill(200);
    for (let y = 200; y < 360; y++) {
      for (let x = 200; x < 360; x++) data.fill(40, (y * LOCATE_PX + x) * 4, (y * LOCATE_PX + x) * 4 + 3);
    }
    const whole = cropAround({ x0: 200, y0: 200, x1: 360, y1: 360 }, region, LOCATE_PX, LOCATE_PX);
    expect(inkOnEdge(data, whole, region)).toBe(false);
    // The guide missed the label's left part: the usual margin cuts it, the wide one doesn't.
    const missed = { x0: 270, y0: 200, x1: 390, y1: 320 };
    expect(inkOnEdge(data, cropAround(missed, region, LOCATE_PX, LOCATE_PX), region)).toBe(true);
    expect(cropAround(missed, region, LOCATE_PX, LOCATE_PX, 0.7).sx).toBeLessThan(200);
  });

  it('sends no more than the engine uses per grid cell, and never enlarges', () => {
    expect(sentScale(60) * 60).toBeCloseTo(MAX_SENT_CELL_PX);
    expect(sentScale(12)).toBe(1);
  });

  it('measures glare inside the grids only', () => {
    const size = 100;
    const data = new Uint8ClampedArray(size * size * 4).fill(120);
    for (let y = 0; y < 50; y++) {
      for (let x = 0; x < 50; x++) data.fill(255, (y * size + x) * 4, (y * size + x) * 4 + 3);
    }
    expect(glareShare(data, size, { x0: 0, y0: 0, x1: 50, y1: 50 })).toBe(1);
    expect(glareShare(data, size, { x0: 50, y0: 50, x1: 100, y1: 100 })).toBe(0);
    expect(glareShare(data, size, { x0: 0, y0: 0, x1: 100, y1: 100 })).toBeCloseTo(0.25);
  });
});
