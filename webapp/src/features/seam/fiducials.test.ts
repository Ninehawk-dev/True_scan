import { describe, expect, it } from 'vitest';
import { findMarkers } from './fiducials';
import { otsu } from './measure';
import { downsample, render, SUPERSAMPLE } from './synth';

function stripes(w: number, h: number, pitch: number, barW: number): Uint8ClampedArray {
  const f = SUPERSAMPLE;
  const bw = w * f;
  const bh = h * f;
  const px = new Uint8ClampedArray(bw * bh).fill(235);
  for (let y = Math.round(bh * 0.2); y < bh * 0.8; y += 1) {
    for (let x = Math.round(bw * 0.05); x < bw * 0.95; x += pitch * f) {
      for (let d = 0; d < barW * f; d += 1) {
        const p0 = Math.round(x + d);
        if (p0 >= 0 && p0 < bw) px[y * bw + p0] = 20;
      }
    }
  }
  return downsample(px, bw, bh, f);
}

const find = (pixels: Uint8ClampedArray, w: number, h: number) => findMarkers(pixels, w, h, otsu(pixels));

describe('finding the band corner markers', () => {
  it('finds all four on a band held square', () => {
    const { pixels, scene } = render({ pitchDeg: 6 });
    expect(find(pixels, scene.width, scene.height)).toHaveLength(4);
  });

  // The whole point of using a ratio: it survives the label being tilted or folded away.
  it('still finds all four folded over a corner and swung', () => {
    for (const view of [{ foldDeg: 45 }, { yawDeg: 25 }, { yawDeg: -20, foldDeg: 30 }]) {
      const { pixels, scene } = render({ pitchDeg: 6, ...view });
      expect(find(pixels, scene.width, scene.height).length, JSON.stringify(view)).toBe(4);
    }
  });

  /**
   * Folded hard and seen from one side, the far face's markers are squeezed to under two
   * pixels a unit and cannot be told from anything else. That is a real limit of the frame,
   * not a tuning problem — and it is useful rather than fatal: finding markers on one face
   * only is exactly the signal for telling someone to turn the pack towards the camera.
   */
  it('finds only the near face when the pack is folded almost flat away', () => {
    const { pixels, scene } = render({ pitchDeg: 6, foldDeg: 70 });
    const markers = find(pixels, scene.width, scene.height);
    expect(markers).toHaveLength(2);
    // Both on the same side of the frame's middle, which is how that case is recognised.
    const above = markers.filter((m) => m.y < scene.height / 2).length;
    expect(above === 0 || above === markers.length).toBe(true);
  });

  it('finds none in stripes that only look like a band from a distance', () => {
    expect(find(stripes(960, 540, 24, 6), 960, 540)).toHaveLength(0);
  });

  it('finds none in an empty frame', () => {
    const blank = new Uint8ClampedArray(640 * 480).fill(210);
    expect(find(blank, 640, 480)).toHaveLength(0);
  });

  it('places them at the corners, two per face', () => {
    const { pixels, scene } = render({ pitchDeg: 6 });
    const markers = find(pixels, scene.width, scene.height).sort((a, b) => a.y - b.y);
    const top = markers.slice(0, 2);
    const bottom = markers.slice(2);
    // Two above the fold and two below, each pair far apart across the band.
    expect(Math.abs((top[0]?.x ?? 0) - (top[1]?.x ?? 0))).toBeGreaterThan(scene.width * 0.4);
    expect(Math.abs((bottom[0]?.x ?? 0) - (bottom[1]?.x ?? 0))).toBeGreaterThan(scene.width * 0.4);
  });
});
