/**
 * Many frames into one reading.
 *
 * A single frame can be unlucky — a hand moving, a reflection across two bars, a moment when
 * one face is too steep. Reading the strip for a few seconds and taking the middle of what
 * came back is what makes the number worth anything, and the agreement between frames is
 * itself the signal for whether to trust it. Video here is for confidence, not for geometry:
 * every frame is measured on its own, and nothing is accumulated across them but the answers.
 */
import type { Measurement, Saw } from './measure';
import type { SealReading } from './verdict';

export interface Tally {
  /** Every frame looked at, including the ones that gave nothing. */
  frames: number;
  slips: number[];
  spreads: number[];
  bars: number[];
  /** What to tell the person holding the phone, from the most recent frame that failed. */
  guidance: string | null;
  /**
   * The most the camera managed in any one frame.
   *
   * When nothing reads, "seal not checked" on its own gives whoever is holding the phone
   * nothing to act on and whoever is fixing it nothing to go on. How many corner markers
   * were seen separates "pointed at the wrong thing" from "band found but bars unreadable",
   * which are different problems with different answers.
   */
  best: { markers: number; bars: number };
  /** The frame that got furthest, and where it stopped. */
  furthest: Saw | null;
}

export const emptyTally: Tally = {
  frames: 0, slips: [], spreads: [], bars: [], guidance: null, best: { markers: 0, bars: 0 }, furthest: null,
};

/** How far through the reading each step is, so the best attempt can be kept. */
const REACH: Record<Saw['stage'], number> = {
  'no-bars': 0, 'no-fold': 1, 'one-side': 2, 'lopsided': 3, 'not-a-band': 4,
  'no-scale': 5, 'no-pairing': 6, read: 7,
};

/** What to say about the step that gave way, in terms of what to do about it. */
export function sawWords(saw: Saw | null): string {
  if (!saw) return 'Nothing was read at all.';
  const counts = `${saw.markers} of 4 corner markers, ${saw.tracks} bars traced`;
  switch (saw.stage) {
    case 'no-bars':
      return `${counts}. Too few bars to work with — move closer so the band fills the frame.`;
    case 'no-fold':
      return `${counts}. The bars were found but the fold could not be placed. All four corner `
        + 'markers in shot would settle it.';
    case 'one-side':
      return `${counts}, ${saw.near} on one side of the fold and ${saw.far} on the other. The bars are `
        + 'being read but the fold is in the wrong place, which is what happens on a flat label with '
        + 'fewer than four markers.';
    case 'lopsided':
      return `${counts}. One face is far more edge-on than the other — turn the pack towards the camera.`;
    case 'not-a-band':
      return `${counts}. The spacing does not match the seal band's.`;
    case 'no-scale':
      return `${counts}. The bar spacing could not be matched to the band's.`;
    case 'no-pairing':
      return `${counts}, ${saw.near} and ${saw.far} across the fold. The two halves could not be lined up.`;
    default:
      return `${counts}. Read.`;
  }
}

/**
 * How many good readings make a verdict.
 *
 * One, because the band is read from a photograph taken on purpose rather than from frames
 * snatched off a live preview. A still is the better picture — held steady, focused, exposed
 * — and reading several blurred ones never made up for reading one sharp one. What a single
 * reading cannot give is agreement between frames, so the bars' agreement within the one
 * frame has to carry that weight on its own.
 */
export const ENOUGH_FRAMES = 1;

export function addFrame(tally: Tally, reading: Measurement): Tally {
  const best = {
    markers: Math.max(tally.best.markers, reading.markers?.length ?? 0),
    bars: Math.max(tally.best.bars, reading.saw?.tracks ?? reading.bars ?? 0),
  };
  const furthest = reading.saw
    && (!tally.furthest || REACH[reading.saw.stage] >= REACH[tally.furthest.stage])
    ? reading.saw
    : tally.furthest;
  if (!reading.ok || reading.slipMm === undefined) {
    return { ...tally, frames: tally.frames + 1, guidance: reading.reason ?? tally.guidance, best, furthest };
  }
  return {
    frames: tally.frames + 1,
    slips: [...tally.slips, reading.slipMm],
    spreads: [...tally.spreads, reading.spreadMm ?? 0],
    bars: [...tally.bars, reading.bars ?? 0],
    guidance: null,
    best,
    furthest,
  };
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number)
    : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * The reading to judge, or null while there is still too little to go on.
 *
 * The spread reported is the wider of two disagreements: between the bars within a frame,
 * and between one frame and the next. Either one being large means the same thing — that
 * this reading should not be turned into a verdict.
 */
export function settle(tally: Tally): SealReading | null {
  if (tally.slips.length < ENOUGH_FRAMES) return null;
  const slipMm = median(tally.slips);
  const betweenFrames = median(tally.slips.map((s) => Math.abs(s - slipMm)));
  const withinFrames = median(tally.spreads);
  return {
    slipMm,
    spreadMm: Math.max(betweenFrames, withinFrames),
    bars: Math.round(median(tally.bars)),
    frames: tally.slips.length,
  };
}

/** How far along the reading is, 0 to 1, for a progress indicator that means something. */
export const progressOf = (tally: Tally) => Math.min(1, tally.slips.length / ENOUGH_FRAMES);
