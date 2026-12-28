import { describe, expect, it } from 'vitest';
import { MIN_CODE_PX, assessCodes, boundsOf, longSide, toStagePercent, type DetectedCode } from './codeGuide';

/** A landscape code `w`×`h` decode px with its top-left at (x, y). */
const code = (text: string, x: number, y: number, w: number, h: number): DetectedCode => ({
  text,
  corners: [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ],
});

describe('code guide', () => {
  it('measures the longest edge of a code', () => {
    expect(longSide(code('DAGT', 10, 10, 300, 130).corners)).toBe(300);
  });

  it('asks to point at the SecureCode when no valid code is visible', () => {
    expect(assessCodes([], 640, 622)).toEqual({ kind: 'none' });
    expect(assessCodes([code('hello world', 0, 0, 300, 130)], 640, 622)).toEqual({ kind: 'none' });
  });

  it('asks to fit the whole SecureCode when only one of its codes is visible', () => {
    const top = code('DAGT', 50, 50, 300, 130);
    expect(assessCodes([top], 640, 622).kind).toBe('partial');
    expect(assessCodes([top, top], 640, 622).kind).toBe('partial');
  });

  it('asks to move closer until the codes are big enough for the engine, in camera pixels', () => {
    // 200 decode px on a 640 canvas scaled from a 622 px crop ≈ 194 camera px.
    const guide = assessCodes([code('DAGT', 0, 0, 200, 90), code('C2KY', 250, 100, 90, 200)], 640, 622);
    expect(guide).toEqual({ kind: 'too_far', codePx: 194 });
  });

  it('asks to move back when the SecureCode would overflow the frame', () => {
    const guide = assessCodes([code('DAGT', 0, 0, 420, 180), code('C2KY', 440, 200, 180, 420)], 640, 622);
    expect(guide.kind).toBe('too_close');
  });

  it('is ready when both codes are in range', () => {
    const guide = assessCodes([code('DAGT', 60, 60, 311, 138), code('C2KY', 400, 220, 138, 311)], 622, 622);
    expect(guide).toEqual({ kind: 'ok', codePx: 311 });
    expect(guide.kind === 'ok' && guide.codePx).toBeGreaterThanOrEqual(MIN_CODE_PX);
  });

  it('maps decode-canvas positions onto the stage', () => {
    expect(toStagePercent(0, 640, 0.864)).toBeCloseTo(6.8);
    expect(toStagePercent(640, 640, 0.864)).toBeCloseTo(93.2);
    expect(toStagePercent(320, 640, 0.864)).toBeCloseTo(50);
  });

  it('follows the enlarged preview, which grows about its middle', () => {
    expect(toStagePercent(320, 640, 0.864, 1.8)).toBeCloseTo(50);
    expect(toStagePercent(420, 640, 0.864, 1.8)).toBeCloseTo(74.3);
    // Searched, but outside the picture shown.
    expect(toStagePercent(600, 640, 0.864, 1.8)).toBeGreaterThan(100);
  });

  it('puts one box round both codes', () => {
    const corners = [...code('DAGT', 10, 20, 300, 130).corners, ...code('C2KY', 320, 90, 130, 300).corners];
    expect(boundsOf(corners)).toEqual({ x0: 10, y0: 20, x1: 450, y1: 390 });
  });
});
