/**
 * Turning two measurements into one thing to say.
 *
 * The pattern decides whether the label is genuine. The seal decides whether the pack has
 * been opened. They are not equal partners, and the order matters:
 *
 *   - If the pattern does not come back genuine, the seal is not mentioned at all. A label
 *     that may be a copy tells you nothing about whether this particular pack was opened,
 *     and showing "sealed" beside a failed check reads as reassurance it hasn't earned. The
 *     shopper sees the ordinary could-not-verify screen, unchanged.
 *   - If the pattern is genuine, the seal result is added to the genuine screen.
 *
 * And the seal has three answers, not two. Between the slip a sealed pack shows and the slip
 * an opened one shows there is a span where the reading does not say, and "opened" is an
 * accusation — so where it cannot tell, it says so.
 */

export type SealState = 'sealed' | 'opened' | 'unchecked';

export interface SealModel {
  kind: 'none' | 'threshold';
  ready: boolean;
  cut_mm?: number;
  unsure_low_mm?: number;
  unsure_high_mm?: number;
  separated?: boolean;
  accuracy?: number;
  sealed: number;
  opened: number;
  needs: number;
  reason?: string;
}

export interface SealReading {
  slipMm: number;
  spreadMm: number;
  bars: number;
  frames: number;
}

/**
 * What a measured slip means, given what the bench has been taught.
 *
 * Returns `unchecked` for everything it cannot stand behind: no model yet, nothing measured,
 * a reading the bars disagreed about, or a slip inside the span where sealed and opened
 * packs overlap.
 */
export function sealFrom(model: SealModel | null, reading: SealReading | null): SealState {
  if (!model || !model.ready || !reading) return 'unchecked';
  const low = model.unsure_low_mm;
  const high = model.unsure_high_mm;
  if (low === undefined || high === undefined) return 'unchecked';
  // Bars that disagree with each other mean the frame was read badly, whatever the median says.
  if (reading.spreadMm > MAX_SPREAD_MM) return 'unchecked';
  const slip = Math.abs(reading.slipMm);
  if (slip <= low) return 'sealed';
  if (slip >= high) return 'opened';
  return 'unchecked';
}

/** How much the bars may disagree before the frame is not worth a verdict. */
export const MAX_SPREAD_MM = 0.25;

export interface Combined {
  /** Which screen the shopper sees. The seal never changes this. */
  show: 'genuine' | 'unverified';
  /** Absent on the unverified screen — deliberately, not by omission. */
  seal?: SealState;
}

/**
 * The pattern verdict decides the screen; the seal only ever adds a line to the genuine one.
 */
export function combine(patternVerdict: string | null, seal: SealState): Combined {
  if (patternVerdict !== 'AUTHENTIC') return { show: 'unverified' };
  return { show: 'genuine', seal };
}

/** What the genuine screen says about the seal, in the shopper's words. */
export function sealWords(seal: SealState): { title: string; detail: string } {
  if (seal === 'sealed') {
    return {
      title: 'Seal intact',
      detail: 'The seal band lines up across the fold, so this pack has not been opened since it was filled.',
    };
  }
  if (seal === 'opened') {
    return {
      title: 'Seal has been broken',
      detail: 'The two halves of the seal band no longer line up. This pack has been opened and closed again. '
        + 'The label itself is genuine — check the contents before you use them.',
    };
  }
  return {
    title: 'Seal not checked',
    detail: 'The seal band was not read this time. The label is genuine; to check the seal as well, '
      + 'hold the phone square to the band so the whole strip is in view.',
  };
}
