/** A DataMatrix found in a frame, with its corners in decode-canvas pixels. */
export interface DetectedCode {
  text: string;
  corners: Array<{ x: number; y: number }>;
}

/** Each SecureCode carries two DataMatrix codes, each holding four Base32 characters. */
const SHARE = /^[A-Z2-7]{4}$/;

/** The engine flags a capture as too far when the top code is under 200 camera px; keep a margin. */
export const MIN_CODE_PX = 240;

/** The whole SecureCode spans about 1.51× a code's long side (layout 762 / 504 px). */
const BLOCK_PER_CODE = 762 / 504;

/** Keep the whole SecureCode within this share of the captured frame. */
const MAX_BLOCK_SHARE = 0.95;

export type CodeGuide =
  | { kind: 'none' }
  | { kind: 'partial' }
  | { kind: 'too_far'; codePx: number }
  | { kind: 'too_close'; codePx: number }
  | { kind: 'ok'; codePx: number };

/** Longest edge of a code's corner quadrilateral. */
export function longSide(corners: DetectedCode['corners']): number {
  let longest = 0;
  corners.forEach((point, index) => {
    const next = corners[(index + 1) % corners.length];
    if (next) longest = Math.max(longest, Math.hypot(next.x - point.x, next.y - point.y));
  });
  return longest;
}

/**
 * Where the SecureCode stands in a frame: both codes must be visible and big
 * enough for the engine, without the SecureCode overflowing the capture.
 *
 * @param decodePx side of the square canvas the codes were found in
 * @param cropPx   side of the camera region that canvas was scaled from
 */
export function assessCodes(codes: DetectedCode[], decodePx: number, cropPx: number): CodeGuide {
  const shares = new Map<string, DetectedCode>();
  for (const code of codes) if (SHARE.test(code.text) && !shares.has(code.text)) shares.set(code.text, code);
  if (shares.size === 0) return { kind: 'none' };
  if (shares.size === 1) return { kind: 'partial' };

  const codePx = Math.round(Math.max(...[...shares.values()].map((code) => longSide(code.corners))) * (cropPx / decodePx));
  if (codePx < MIN_CODE_PX) return { kind: 'too_far', codePx };
  if (codePx * BLOCK_PER_CODE > cropPx * MAX_BLOCK_SHARE) return { kind: 'too_close', codePx };
  return { kind: 'ok', codePx };
}

export function guideHint(guide: CodeGuide): string {
  switch (guide.kind) {
    case 'none':
      return 'Point the camera at the SecureCode';
    case 'partial':
      return 'Fit the whole SecureCode inside the frame';
    case 'too_far':
      return 'Move closer to the SecureCode';
    case 'too_close':
      return 'Move back a little';
    case 'ok':
      return 'Hold steady — capturing';
  }
}

/** Decode-canvas point → percentage position on the stage, where the capture covers the central `cropShare`. */
export function toStagePercent(value: number, decodePx: number, cropShare: number): number {
  return ((1 - cropShare) / 2 + (value / decodePx) * cropShare) * 100;
}
