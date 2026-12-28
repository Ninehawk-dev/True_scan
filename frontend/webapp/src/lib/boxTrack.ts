import { HOLD_MS } from './aimGate';
import type { Box } from './colourGuide';

/**
 * The box drawn round the SecureCode, kept calm: each look finds it a little differently, and a box that
 * jitters looks broken. Pure; positions are percentages of the picture shown.
 */

/** How far the box moves towards each new look: a small wander is smoothed, a real move is followed. */
const FOLLOW = 0.35;
const FOLLOW_FAST = 0.8;
/** A move beyond this is the phone being moved. */
const REAL_MOVE = 8;
/** A move below this isn't worth redrawing. */
const STILL = 1.5;

export interface BoxTrack {
  box: Box | null;
  seenAt: number;
}

export const NO_BOX: BoxTrack = { box: null, seenAt: -Infinity };

const EDGES = ['x0', 'y0', 'x1', 'y1'] as const;

/** The track after a look at `at` that found the label at `found`, or didn't. */
export function followBox(track: BoxTrack, found: Box | null, at: number): BoxTrack {
  if (!found) return track.box && at - track.seenAt > HOLD_MS ? NO_BOX : track;
  const { box } = track;
  if (!box) return { box: found, seenAt: at };
  const move = Math.max(...EDGES.map((edge) => Math.abs(found[edge] - box[edge])));
  if (move < STILL) return { box, seenAt: at };
  const share = move > REAL_MOVE ? FOLLOW_FAST : FOLLOW;
  const step = (edge: (typeof EDGES)[number]) => box[edge] + (found[edge] - box[edge]) * share;
  return { box: { x0: step('x0'), y0: step('y0'), x1: step('x1'), y1: step('y1') }, seenAt: at };
}
