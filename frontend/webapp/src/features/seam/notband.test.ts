import { describe, expect, it } from 'vitest';
import { measure } from './measure';
import { downsample, render, SUPERSAMPLE } from './synth';

// Drawn large and averaged down, exactly as the band is, so the comparison is fair.
function stripes(w: number, h: number, pitch: number, barW: number, kink = 0): Uint8ClampedArray {
  const f = SUPERSAMPLE;
  const bw = w * f;
  const bh = h * f;
  const px = new Uint8ClampedArray(bw * bh).fill(235);
  for (let y = Math.round(bh * 0.2); y < bh * 0.8; y += 1) {
    const shift = y > bh / 2 ? kink * f : 0;
    for (let x = Math.round(bw * 0.05); x < bw * 0.95; x += pitch * f) {
      for (let d = 0; d < barW * f; d += 1) {
        const p0 = Math.round(x + shift + d);
        if (p0 >= 0 && p0 < bw) px[y * bw + p0] = 20;
      }
    }
  }
  return downsample(px, bw, bh, f);
}

describe('telling the band from anything else striped', () => {
  // A label is covered in dark runs that are not the seal band: the DataMatrix beside it,
  // a barcode, ruled artwork. Before this check the measurement read evenly spaced stripes
  // happily and returned a confident slip, which is how a pack that was never looked at
  // ends up with a verdict.
  it('refuses evenly spaced stripes that are not the band', () => {
    const m = measure(stripes(960, 540, 24, 6, 8), 960, 540);
    expect(m.ok).toBe(false);
    expect(m.reason).toMatch(/doesn't look like a seal band/);
  });

  it('still reads the real band, flat, slipped, folded and swung', () => {
    const cases = [
      ['flat', {}], ['slipped', { slipMm: 0.8 }],
      ['folded', { foldDeg: 45 }], ['swung', { yawDeg: 25 }],
    ] as const;
    for (const [name, opts] of cases) {
      const { pixels, scene } = render({ pitchDeg: 6, ...opts });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `${name}: ${m.reason}`).toBe(true);
      expect(m.fitError as number, name).toBeLessThan(0.08);
    }
  });
});
