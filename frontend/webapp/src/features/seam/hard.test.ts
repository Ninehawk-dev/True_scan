import { describe, expect, it } from 'vitest';
import { measure } from './measure';
import { render } from './synth';

/**
 * The cases a real label on real packaging actually presents, as opposed to a band drawn
 * neatly in the middle of a frame: held too close so the ends run off, lying flat so nothing
 * bends, seen from an angle, only some markers in shot.
 */
describe('a flat label on a pack, framed as people really frame it', () => {
  const cases: Array<[string, Record<string, number>]> = [
    ['both ends off the frame', { focalPx: 2800, width: 1280, height: 960 }],
    ['well off the frame', { focalPx: 4200, width: 1280, height: 960 }],
    ['ends just inside', { focalPx: 1500, width: 1280, height: 960 }],
    ['off-centre and tilted', { focalPx: 2600, width: 1280, height: 960, pitchDeg: 10, yawDeg: 12 }],
  ];

  for (const [name, view] of cases) {
    it(`reads an intact seal ${name}`, () => {
      const { pixels, scene } = render({ widthMm: 148, heightMm: 19.5, distanceMm: 180, foldDeg: 0, ...view });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `${name}: ${m.reason} (stage ${m.saw?.stage})`).toBe(true);
      expect(Math.abs(m.slipMm as number), name).toBeLessThan(0.2);
    });

    it(`reads a broken seal ${name}`, () => {
      const { pixels, scene } = render({ widthMm: 148, heightMm: 19.5, distanceMm: 180, foldDeg: 0, slipMm: 0.8, ...view });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `${name}: ${m.reason} (stage ${m.saw?.stage})`).toBe(true);
      expect(Math.abs(m.slipMm as number), name).toBeGreaterThan(0.5);
    });
  }
});
