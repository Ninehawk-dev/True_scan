/**
 * Decides, look by look, what the live scanner says and when it may take the photo: the SecureCode is in
 * view, at the size whose photo the server reads best, lit, and in focus for long enough. Pure: the scanner
 * feeds it what it sees and draws what it returns.
 */

/**
 * Every number below is PROVISIONAL, from photos stored up to 28 Dec 2026, until the phone bench is done.
 *
 * Size, in px per grid cell of a 1920 px wide video. A camera still has about 1.7 times as many. The server
 * refuses one under 11.2 px per cell as too far, so the smaller limit gives 12; the larger gives 15-16, where
 * a lens held that close may not focus: the focus check has the last word there.
 */
export const READY_CELL = { min: 7, max: 9.2 };
/** Once the size is right it stays right this far past the limits, so the box doesn't flicker at the edge. */
const CELL_SLACK = 0.2;
/** Sizes a photo taken by hand can still be read at: outside them "tap the button" would waste a try. */
const TAP_CELL = { min: 6.7, max: 11 };
/** labelSharpness (best of the last looks) below this gave soft photos in 6 of 10 cases. */
export const FOCUS_FLOOR = 0.4;
/** A look counts as focused when it is this close to the sharpest of the last PEAK_MS: the lens has settled. */
const NEAR_PEAK = 0.85;
const PEAK_MS = 3000;
/** One look varies a little; the floor is held against the best of this many. */
const FLOOR_LOOKS = 3;
/** Focus must hold this long. One bad look in FORGIVE_MS is let pass, a second starts the wait again. */
const FOCUS_MS = 500;
const FORGIVE_MS = 1000;
/** The solid box is shown this long before the photo, so the shopper sees it. */
const READY_SHOWN_MS = 300;
/** Out of focus this long: a little more distance usually lets the lens focus. */
const REFOCUS_MS = 3000;
/** Held up by the same thing this long: offer the button. */
const TAP_MS = 6000;
/**
 * A tap while the label is smaller than this is answered with "Move closer", not with a photo. Of the 90 live photos
 * up to 2 Jan 2027 whose cell size was noted, 16 were smaller: 2 of them were large enough for the server. From here
 * up 73 of 74 were, so a tap there is taken even while the screen still says "Move closer".
 */
const SMALL_CELL = 6.4;
/** Too small for this long, a tap is let through: this phone may not focus any closer, and nobody may be stuck. */
const TAP_ANYWAY_MS = 10_000;
/** The label counts as still there this long after it was last found. */
export const HOLD_MS = 500;
/** So many looks must agree before the state changes. */
const AGREE = 2;

export type AimState =
  | 'searching'
  | 'partial'
  | 'too_far'
  | 'too_close'
  | 'dark'
  | 'glare'
  | 'blurred'
  | 'refocus'
  | 'ready'
  | 'tap';

export const AIM_HINT: Record<AimState, string> = {
  searching: 'Point the camera at the SecureCode',
  partial: 'Fit the whole SecureCode in the frame',
  too_far: 'Move closer',
  too_close: 'Move back slightly',
  dark: 'Too dark. Find more light',
  glare: 'Glare on the label. Tilt it away from the light',
  blurred: 'Focusing, hold still',
  refocus: 'Move back slightly',
  ready: 'Hold still',
  tap: 'Tap the button to take the photo',
};

type Size = 'too_far' | 'too_close' | 'ok';

/** One look at the picture. A colour label is measured; a classic one is judged by its two codes. */
export type Look =
  | { kind: 'none' }
  | { kind: 'partial' }
  | { kind: 'colour'; cellPx: number; sharpness: number; moving: boolean; light: 'dark' | 'glare' | 'ok' }
  | { kind: 'classic'; size: Size; sharp: boolean; moving: boolean; light: 'dark' | 'glare' | 'ok' };

export interface Gate {
  state: AimState;
  /** The photo may be taken now. */
  fire: boolean;
  /** A state seen once, waiting for a second look to agree. */
  next: AimState | null;
  agreed: number;
  sizeOk: boolean;
  recent: Array<{ at: number; sharpness: number }>;
  focusedSince: number | null;
  /** The last look that was not in focus at the right size. */
  softAt: number;
  blurredSince: number | null;
  readySince: number | null;
  /** What the photo is held up by, and since when. */
  heldUp: { by: 'partial' | Size; since: number } | null;
  /** The label is so small that a photo taken by hand would come back as too far. */
  tooSmall: boolean;
  seenAt: number;
}

export const NEW_GATE: Gate = {
  state: 'searching',
  fire: false,
  next: null,
  agreed: 0,
  sizeOk: false,
  recent: [],
  focusedSince: null,
  softAt: -Infinity,
  blurredSince: null,
  readySince: null,
  heldUp: null,
  tooSmall: false,
  seenAt: -Infinity,
};

function sizeOf(look: Extract<Look, { kind: 'colour' | 'classic' }>, wasOk: boolean): Size {
  if (look.kind === 'classic') return look.size;
  const slack = wasOk ? CELL_SLACK : 0;
  if (look.cellPx < READY_CELL.min - slack) return 'too_far';
  return look.cellPx > READY_CELL.max + slack ? 'too_close' : 'ok';
}

/** Whether a photo taken by hand at this size is worth sending. */
function worthTapping(look: Look): boolean {
  if (look.kind === 'classic') return look.size === 'ok';
  return look.kind === 'colour' && look.cellPx >= TAP_CELL.min && look.cellPx <= TAP_CELL.max;
}

/** Whether a tap on the button should be answered with "Move closer" instead of a photo. */
export function tapTooFar(gate: Gate, at: number): boolean {
  return gate.tooSmall && gate.heldUp !== null && at - gate.heldUp.since < TAP_ANYWAY_MS;
}

function inFocus(look: Look, recent: Gate['recent']): boolean {
  if (look.kind === 'classic') return look.sharp && !look.moving;
  if (look.kind !== 'colour' || look.moving) return false;
  const best = Math.max(...recent.slice(-FLOOR_LOOKS).map((r) => r.sharpness));
  const peak = Math.max(...recent.map((r) => r.sharpness));
  return best >= FOCUS_FLOOR && look.sharpness >= NEAR_PEAK * peak;
}

/** The gate after one more look, taken at `at` (ms, any clock that only goes forward). */
export function nextGate(gate: Gate, look: Look, at: number): Gate {
  if (look.kind === 'none') {
    // A single missed look says nothing: codes flicker in and out of a moving picture.
    return at - gate.seenAt <= HOLD_MS ? { ...gate, fire: false } : NEW_GATE;
  }

  const size = look.kind === 'partial' ? null : sizeOf(look, gate.sizeOk);
  const sizeOk = size === 'ok';
  const recent =
    look.kind === 'colour' ? [...gate.recent.filter((r) => at - r.at <= PEAK_MS), { at, sharpness: look.sharpness }] : gate.recent;

  const focused = sizeOk && inFocus(look, recent);
  const focusedSince = focused ? (gate.focusedSince ?? at) : at - gate.softAt <= FORGIVE_MS ? null : gate.focusedSince;
  const steady = focused && focusedSince !== null && at - focusedSince >= FOCUS_MS;

  let seen: AimState;
  if (look.kind === 'partial') seen = 'partial';
  else if (size !== 'ok') seen = size ?? 'partial';
  else if (look.light !== 'ok') seen = look.light;
  else seen = steady ? 'ready' : 'blurred';

  // Moving from too far to too close is getting somewhere; six seconds of one of them is not.
  const by = size ?? 'partial';
  const heldUp: NonNullable<Gate['heldUp']> = seen === 'ready' || gate.heldUp?.by !== by ? { by, since: at } : gate.heldUp;
  const blurredSince = seen === 'blurred' ? (gate.blurredSince ?? at) : null;
  if (seen !== 'ready' && at - heldUp.since >= TAP_MS && worthTapping(look)) seen = 'tap';
  else if (seen === 'blurred' && blurredSince !== null && at - blurredSince >= REFOCUS_MS) seen = 'refocus';

  // Ready has already lasted FOCUS_MS; anything else must be seen twice before the screen changes.
  const agreed = seen === gate.next ? gate.agreed + 1 : 1;
  const changes = seen !== gate.state && (seen === 'ready' || agreed >= AGREE);
  const state = changes ? seen : gate.state;
  const readySince = state !== 'ready' ? null : gate.state === 'ready' ? gate.readySince : at;
  return {
    state,
    fire: seen === 'ready' && readySince !== null && at - readySince >= READY_SHOWN_MS,
    next: seen === state ? null : seen,
    agreed: seen === state ? 0 : agreed,
    sizeOk,
    recent,
    focusedSince,
    softAt: focused ? gate.softAt : at,
    blurredSince,
    readySince,
    heldUp,
    tooSmall: look.kind === 'colour' ? look.cellPx < SMALL_CELL : size === 'too_far',
    seenAt: at,
  };
}
