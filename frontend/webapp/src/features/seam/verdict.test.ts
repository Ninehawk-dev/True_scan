import { describe, expect, it } from 'vitest';
import { combine, sealFrom, sealWords, type SealModel, type SealReading } from './verdict';

const taught: SealModel = {
  kind: 'threshold', ready: true, cut_mm: 0.385,
  unsure_low_mm: 0.15, unsure_high_mm: 0.62, separated: true, accuracy: 1,
  sealed: 6, opened: 6, needs: 0,
};
const reading = (slipMm: number, spreadMm = 0.03): SealReading => ({ slipMm, spreadMm, bars: 30, frames: 12 });

describe('what the seal reading means', () => {
  it('calls a small, agreed slip sealed', () => {
    expect(sealFrom(taught, reading(0.04))).toBe('sealed');
    expect(sealFrom(taught, reading(-0.12))).toBe('sealed');
  });

  it('calls a large slip opened, whichever way the flap moved', () => {
    expect(sealFrom(taught, reading(0.9))).toBe('opened');
    expect(sealFrom(taught, reading(-1.4))).toBe('opened');
  });

  // Between the two is a span where sealed packs and opened ones both turn up. Calling it
  // either way is a guess, and guessing "opened" accuses someone.
  it('refuses to guess inside the span where the two overlap', () => {
    expect(sealFrom(taught, reading(0.3))).toBe('unchecked');
    expect(sealFrom(taught, reading(0.6))).toBe('unchecked');
  });

  it('refuses when the bars disagree with each other, however small the median', () => {
    expect(sealFrom(taught, reading(0.02, 0.9))).toBe('unchecked');
  });

  it('refuses before it has been taught anything', () => {
    const untaught: SealModel = { kind: 'none', ready: false, sealed: 0, opened: 0, needs: 12 };
    expect(sealFrom(untaught, reading(0.02))).toBe('unchecked');
    expect(sealFrom(null, reading(0.02))).toBe('unchecked');
  });

  it('refuses when the strip was never read', () => {
    expect(sealFrom(taught, null)).toBe('unchecked');
  });
});

describe('putting the two checks together', () => {
  // The pattern decides the screen. A label that might be a copy says nothing about whether
  // this pack was opened, and "seal intact" beside a failed check reads as reassurance.
  it('says nothing at all about the seal when the pattern did not come back genuine', () => {
    for (const verdict of ['COUNTERFEIT', 'UNABLE_TO_VERIFY', null]) {
      for (const seal of ['sealed', 'opened', 'unchecked'] as const) {
        const out = combine(verdict, seal);
        expect(out.show).toBe('unverified');
        expect(out.seal).toBeUndefined();
      }
    }
  });

  it('adds the seal to the genuine screen', () => {
    expect(combine('AUTHENTIC', 'sealed')).toEqual({ show: 'genuine', seal: 'sealed' });
    expect(combine('AUTHENTIC', 'opened')).toEqual({ show: 'genuine', seal: 'opened' });
    expect(combine('AUTHENTIC', 'unchecked')).toEqual({ show: 'genuine', seal: 'unchecked' });
  });

  it('never tells a shopper the label is fake, and never blames the pack for a bad reading', () => {
    expect(sealWords('opened').detail).toMatch(/label itself is genuine/i);
    expect(sealWords('unchecked').title).toMatch(/not checked/i);
    expect(sealWords('unchecked').detail).not.toMatch(/opened|broken/i);
  });
});
