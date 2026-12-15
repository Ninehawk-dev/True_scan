import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { beforeAll, describe, expect, it } from 'vitest';
import { BAND_MIN_HEIGHT_MM, PagePreview, bandBarCount, bandProblem, defaultBand, footprintMm, placementProblem } from './ArtworkEditor';
import type { ArtworkPage, Placement, SeamBand } from '../lib/types';

const page = (width_mm: number, height_mm: number): ArtworkPage => ({ width_mm, height_mm, trim_box: false });
const code: Placement = { page: 0, x_mm: 4, y_mm: 4, size_mm: 7.5, rotation: 0, white_backing: true };

describe('the seal band in the artwork editor', () => {
  // The preview has to draw the same bars the press prints, so these counts are checked
  // against seam_band.bar_columns in the engine. If one side changes, this fails.
  it('counts bars exactly as the engine does', () => {
    const counts: Record<number, number> = { 12: 6, 18: 10, 20: 11, 25: 14, 30: 16, 40: 22, 60: 34 };
    for (const [width, expected] of Object.entries(counts)) {
      expect(bandBarCount(Number(width)), `${width} mm`).toBe(expected);
    }
  });

  it('offers a default that already fits the label, at every label size we print', () => {
    const sizes: Array<[number, number]> = [
      [148.17, 47.62], // the label in use today
      [100, 60], [80, 40], [60, 25], [50, 20], [40, 30], [210, 297],
    ];
    for (const [w, h] of sizes) {
      const band = defaultBand(page(w, h));
      expect(bandProblem(band, page(w, h)), `${w} × ${h} mm`).toBeNull();
      expect(band.x_mm + band.width_mm).toBeLessThanOrEqual(w);
      expect(band.y_mm + band.height_mm).toBeLessThanOrEqual(h);
    }
  });

  it('drops the default clear of the SecureCode instead of handing back an error', () => {
    // The real label: a 15 mm code near the top leaves room for the band only below it.
    const label = page(148.17, 47.62);
    const placed: Placement = { page: 0, x_mm: 112, y_mm: 1.5, size_mm: 15, rotation: 0, white_backing: true };
    const band = defaultBand(label, placed);
    expect(bandProblem(band, label)).toBeNull();
    expect(placementProblem({ ...placed, seam: band }, [label])).toBeNull();
    expect(band.y_mm).toBeGreaterThanOrEqual(placed.y_mm + footprintMm(15, true));
  });

  it('says plainly when a label is too small to carry a band at all', () => {
    const tiny = page(30, 12);
    expect(bandProblem(defaultBand(tiny), tiny)).toMatch(/too short/);
    expect(bandProblem({ x_mm: 0, y_mm: 0, width_mm: 6, height_mm: BAND_MIN_HEIGHT_MM }, page(30, 40))).toMatch(/too narrow/);
  });

  it('refuses a band that runs off the label', () => {
    const label = page(100, 60);
    const off = { x_mm: 60, y_mm: 10, width_mm: 50, height_mm: 20 };
    expect(bandProblem(off, label)).toMatch(/runs off the page/);
    expect(placementProblem({ ...code, seam: off }, [label])).toMatch(/runs off the page/);
  });

  it('leaves artwork without a band exactly as it was', () => {
    const label = page(100, 60);
    expect(placementProblem(code, [label])).toBeNull();
    expect(placementProblem({ ...code, seam: null }, [label])).toBeNull();
  });
});

// The band is dragged and resized by hand, so the clamp is what keeps it on the label.
// jsdom gives no layout, but the preview's scale only depends on its width state, which
// stays at its 560px default here — so a pixel delta maps to a known millimetre delta.
describe('dragging the band in the preview', () => {
  const label: ArtworkPage = { width_mm: 100, height_mm: 60, trim_box: false };
  const start: SeamBand = { x_mm: 20, y_mm: 20, width_mm: 40, height_mm: 20 };

  beforeAll(() => {
    // Not implemented in jsdom; the component captures the pointer so a fast drag keeps up.
    Element.prototype.setPointerCapture = () => undefined;
    Element.prototype.releasePointerCapture = () => undefined;
  });

  function mount() {
    const seen: SeamBand[] = [];
    function Harness() {
      const [band, setBand] = useState<SeamBand>(start);
      return (
        <PagePreview
          loadPdf={() => Promise.reject(new Error('no preview in tests'))}
          fileVersion="v1"
          page={label}
          placement={{ page: 0, x_mm: 2, y_mm: 2, size_mm: 7.5, rotation: 0, white_backing: true, seam: band }}
          quietMm={1}
          onMove={() => undefined}
          onBand={(next) => {
            seen.push(next);
            setBand(next);
          }}
        />
      );
    }
    render(<Harness />);
    return { seen, box: screen.getByRole('group', { name: /Seal band/ }) };
  }

  it('stops at the edge however far the pointer is dragged', () => {
    const { seen, box } = mount();
    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: 4000, clientY: 4000, pointerId: 1 });
    const last = seen[seen.length - 1] as SeamBand;
    expect(last).toMatchObject({ x_mm: 60, y_mm: 40, width_mm: 40, height_mm: 20 });

    fireEvent.pointerDown(box, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(box, { clientX: -4000, clientY: -4000, pointerId: 1 });
    const back = seen[seen.length - 1] as SeamBand;
    expect(back.x_mm).toBe(0);
    expect(back.y_mm).toBe(0);
  });

  it('stops growing at the edge when the corner is dragged', () => {
    const { seen, box } = mount();
    const handle = box.querySelector('.handle') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0, pointerId: 1 });
    fireEvent.pointerMove(handle, { clientX: 4000, clientY: 4000, pointerId: 1 });
    const last = seen[seen.length - 1] as SeamBand;
    expect(last).toMatchObject({ x_mm: 20, y_mm: 20, width_mm: 80, height_mm: 40 });
  });

  it('keeps arrow-key nudges on the label', () => {
    const { seen, box } = mount();
    for (let i = 0; i < 40; i += 1) fireEvent.keyDown(box, { key: 'ArrowRight', shiftKey: true });
    const last = seen[seen.length - 1] as SeamBand;
    expect(last.x_mm).toBe(60);
  });
});

describe('the band and the SecureCode together', () => {
  const label: ArtworkPage = { width_mm: 100, height_mm: 60, trim_box: false };
  const band: SeamBand = { x_mm: 0, y_mm: 20, width_mm: 100, height_mm: 20 };

  it('refuses to print one on top of the other', () => {
    const over: Placement = { page: 0, x_mm: 40, y_mm: 18, size_mm: 15, rotation: 0, white_backing: true, seam: band };
    expect(placementProblem(over, [label])).toMatch(/on top of the seal band/);
  });

  it('is happy once they are clear of each other', () => {
    const clear: Placement = { page: 0, x_mm: 40, y_mm: 1, size_mm: 7.5, rotation: 0, white_backing: true, seam: band };
    expect(placementProblem(clear, [label])).toBeNull();
  });
});
