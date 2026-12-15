import { describe, expect, it } from 'vitest';
import { barColumns } from './band';
import { measure } from './measure';
import { render } from './synth';

/**
 * These prove the geometry, not the printing.
 *
 * There are no printed cartons yet, so the frames are drawn from the same frozen spec the
 * press uses, with a slip we chose. They show the measurement recovers a slip it was given.
 * Whether a real crease, real ink and a real re-seal leave a slip at all, and how big, is a
 * question only printed samples answer — no threshold should be set from anything here.
 */
describe('reading the slip off a frame', () => {
  it('expects the same bars the engine prints', () => {
    // Checked against seam_band.bar_columns in the engine.
    const counts: Record<number, number> = { 12: 6, 18: 10, 20: 11, 25: 14, 30: 16, 40: 22, 60: 34 };
    for (const [width, expected] of Object.entries(counts)) {
      expect(barColumns(Number(width)).length, `${width} mm`).toBe(expected);
    }
  });

  it('reads no slip on an intact label held square to the camera', () => {
    const { pixels, scene } = render({ pitchDeg: 8 });
    const m = measure(pixels, scene.width, scene.height);
    expect(m.ok, m.reason).toBe(true);
    expect(m.bars).toBeGreaterThanOrEqual(12);
    expect(Math.abs(m.slipMm as number)).toBeLessThan(0.15);
  });

  // The point of the design: the fold can be at any angle, including a box corner, because
  // coincidence on a line is a projective property. The camera is square to the band here —
  // see the gap recorded at the bottom of this file for where that still matters.
  it('is unmoved by how far the corner is folded', () => {
    for (const foldDeg of [0, 20, 45, 60, 70]) {
      const { pixels, scene } = render({ foldDeg, pitchDeg: 6 });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `fold ${foldDeg}°: ${m.reason}`).toBe(true);
      expect(Math.abs(m.slipMm as number), `fold ${foldDeg}°`).toBeLessThan(0.2);
    }
  });

  it('reads back a slip it was given, at the size a re-seal would leave', () => {
    for (const slipMm of [0.3, 0.6, 1.0, 1.6]) {
      const { pixels, scene } = render({ slipMm });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `${slipMm} mm: ${m.reason}`).toBe(true);
      const read = Math.abs(m.slipMm as number);
      expect(read, `${slipMm} mm`).toBeGreaterThan(slipMm * 0.7);
      expect(read, `${slipMm} mm`).toBeLessThan(slipMm * 1.3);
    }
  });

  it('still reads the slip when the pack is folded over a corner', () => {
    for (const foldDeg of [45, 70]) {
      const { pixels, scene } = render({ slipMm: 0.8, foldDeg });
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `fold ${foldDeg}°: ${m.reason}`).toBe(true);
      expect(Math.abs(m.slipMm as number), `fold ${foldDeg}°`).toBeGreaterThan(0.5);
      expect(Math.abs(m.slipMm as number), `fold ${foldDeg}°`).toBeLessThan(1.15);
    }
  });

  it('works the band scale out from the bar spacing', () => {
    const { pixels, scene } = render({ pitchDeg: 6 });
    const m = measure(pixels, scene.width, scene.height);
    // 12.2 px per mm by construction: focal 2200 px at 180 mm.
    expect(m.pxPerMm as number).toBeGreaterThan(11);
    expect(m.pxPerMm as number).toBeLessThan(13.5);
  });

  it('says what to do instead of guessing when there is no band in shot', () => {
    const blank = new Uint8ClampedArray(320 * 240).fill(200);
    const m = measure(blank, 320, 240);
    expect(m.ok).toBe(false);
    expect(m.reason).toMatch(/band/i);
  });

  // Perspective along the band: swing the phone and the bars crowd together at the far end.
  // The bar positions are fitted as a projective map for exactly this, so a flat label reads
  // the same however the phone is swung.
  it('is unmoved by swinging the phone left or right of a flat label', () => {
    for (const yawDeg of [-30, -15, 15, 20, 30]) {
      for (const slipMm of [0, 0.8]) {
        const { pixels, scene } = render({ yawDeg, pitchDeg: 6, slipMm });
        const m = measure(pixels, scene.width, scene.height);
        expect(m.ok, `yaw ${yawDeg}° slip ${slipMm}: ${m.reason}`).toBe(true);
        const read = Math.abs(m.slipMm as number);
        if (slipMm === 0) expect(read, `yaw ${yawDeg}°, intact`).toBeLessThan(0.2);
        else expect(read, `yaw ${yawDeg}°, slipped`).toBeGreaterThan(0.5);
      }
    }
  });

  /**
   * Known gap, and the next thing to fix: a folded corner seen from an angle.
   *
   * Square to the band it is right through a 70 degree fold, and swung left or right it is
   * right on a flat label. Both at once is not reliable yet, and it can read "opened" on an
   * intact label — the one failure this must not have.
   *
   * The cause is the order the steps run in. The fold is found first, then the bars are
   * numbered and the faces paired against it, and only then is the fold settled properly. A
   * poor first guess at the fold therefore locks in a wrong pairing that settling cannot
   * undo, and fold-plus-swing is where the first guess is worst. The fix is to run the loop
   * again — settle the fold, then re-read the bars and re-pair against the settled fold —
   * rather than once through.
   *
   * Until then this is for the calibration bench only, held square to the band. It is not
   * safe in front of a shopper.
   */
  it.todo('holds up when a folded corner is also seen from an angle');

  /**
   * Was the second known gap, now closed by the corner markers.
   *
   * The fold used to be found only from where the bars bend, so a sealed pack lying flat and
   * seen square on gave nothing to find and the whole reading was refused. The markers sit
   * the same distance in from each end, so the fold runs midway between the two pairs — in
   * the band's own millimetres, which is not the midpoint in the picture, so the halfway line
   * is taken by mapping the unit square onto the four markers. For a flat band that is exact
   * and needs no help from the bars at all.
   */
  it('reads a label lying flat, which it could not do from the bars alone', () => {
    const cases: Array<[string, number, Record<string, number>]> = [
      ['square on, intact', 0, { foldDeg: 0, pitchDeg: 0, yawDeg: 0 }],
      ['square on, slipped', 0.8, { foldDeg: 0, pitchDeg: 0, yawDeg: 0, slipMm: 0.8 }],
      ['swung, slipped', 0.8, { foldDeg: 0, pitchDeg: 3, yawDeg: 20, slipMm: 0.8 }],
    ];
    for (const [name, expected, opts] of cases) {
      const { pixels, scene } = render(opts);
      const m = measure(pixels, scene.width, scene.height);
      expect(m.ok, `${name}: ${m.reason}`).toBe(true);
      expect(m.foldFromMarkers, name).toBe(true);
      expect(m.markers, name).toHaveLength(4);
      expect(Math.abs(Math.abs(m.slipMm as number) - expected), name).toBeLessThan(0.2);
    }
  });
});
