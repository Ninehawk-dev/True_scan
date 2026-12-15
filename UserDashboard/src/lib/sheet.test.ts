import { describe, expect, it } from 'vitest';
import { MIN_GUTTER_MM, sheetLayout, sheetsFor, slotOrigins } from './sheet';
import type { ArtworkPage, Placement, Sheet } from './types';

const seal: ArtworkPage = { width_mm: 148.17, height_mm: 47.62, trim_box: false };
const code: Placement = { page: 0, x_mm: 100, y_mm: 3, size_mm: 15, rotation: 0, white_backing: true };
const sheet = (over: Partial<Sheet> = {}): Sheet => ({
  enabled: true, paper: 'A4', orientation: 'portrait',
  margin_mm: 10, gutter_mm: 10, columns: null, rows: null, crop_marks: true, ...over,
});

describe('sheetLayout', () => {
  it('fits labels at their designed size', () => {
    const layout = sheetLayout(sheet(), seal, code);
    expect([layout.columns, layout.rows, layout.per_sheet]).toEqual([1, 4, 4]);
    expect(layout.problem).toBeNull();
  });

  it('keeps labels at their designed size, so the code stays as placed', () => {
    const layout = sheetLayout(sheet(), seal, code);
    expect([layout.label_width_mm, layout.label_height_mm]).toEqual([seal.width_mm, seal.height_mm]);
    expect(layout.scale).toBe(1);
  });

  it('fits a tall narrow label several across', () => {
    const capSeal: ArtworkPage = { width_mm: 31.75, height_mm: 79.37, trim_box: false };
    const layout = sheetLayout(sheet(), capSeal, code);
    expect([layout.columns, layout.rows, layout.per_sheet]).toEqual([4, 3, 12]);
  });

  it('refuses a label bigger than the sheet', () => {
    const huge: ArtworkPage = { width_mm: 400, height_mm: 500, trim_box: false };
    expect(sheetLayout(sheet(), huge, code).problem).toMatch(/doesn't fit on A4/);
  });

  it('never lets labels sit closer than the minimum gap', () => {
    expect(sheetLayout(sheet({ gutter_mm: 2 }), seal, code).gutter_mm).toBe(MIN_GUTTER_MM);
  });

  it('honours a manual row choice, capped to what fits', () => {
    const layout = sheetLayout(sheet({ rows: 99 }), seal, code);
    expect([layout.columns, layout.rows]).toEqual([1, 4]);
  });

  it('spaces slots by label size plus the gap', () => {
    const layout = sheetLayout(sheet(), seal, code);
    const slots = slotOrigins(layout);
    expect(slots[0]).toEqual({ x: 10, y: 10 });
    expect(slots[1]?.y).toBeCloseTo(67.62, 2);
  });
});

describe('sheetsFor', () => {
  it('counts sheets a run needs', () => {
    expect(sheetsFor(12, 14)).toBe(1);
    expect(sheetsFor(100, 14)).toBe(8);
    expect(sheetsFor(0, 14)).toBe(0);
  });
});
