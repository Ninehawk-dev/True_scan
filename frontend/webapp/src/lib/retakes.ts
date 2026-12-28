import type { RetakeReason } from './types';

/** What the shopper should change for the next photo, and which photo of the scan that will be. */
export interface RetakeHint {
  advice: string;
  tryNo?: number;
  maxTries?: number;
  /** The server's own word for what was wrong. */
  reason?: RetakeReason;
}

/** "Photo 2 of 3" for the photo that follows, or null when the server didn't count. */
export function nextPhoto({ tryNo, maxTries }: Pick<RetakeHint, 'tryNo' | 'maxTries'>): string | null {
  return tryNo !== undefined && maxTries !== undefined ? `Photo ${tryNo + 1} of ${maxTries}` : null;
}

/**
 * The engine asked for another photo (blurry, too far, glare, grids unclear): not a verdict yet.
 * Carries the server's reason and which try this was, so the screen can say what to change and
 * how many tries are left.
 */
export class RetakeError extends Error {
  readonly reason?: RetakeReason;
  readonly tryNo?: number;
  readonly maxTries?: number;
  /** What to change, without the count. */
  readonly advice: string;

  constructor(advice: string, detail: { reason?: RetakeReason; tryNo?: number; maxTries?: number } = {}) {
    const next = nextPhoto(detail);
    super(next ? `${next}. ${advice}` : advice);
    this.name = 'RetakeError';
    this.advice = advice;
    this.reason = detail.reason;
    this.tryNo = detail.tryNo;
    this.maxTries = detail.maxTries;
  }
}

/** The scan going on in this tab. Kept in the tab's storage too: the phone's camera can get the page reloaded. */
interface CurrentScan {
  /**
   * A random id every photo of one scan carries, so the server judges them together and ends the scan
   * with one answer. It names nothing about the person or the phone.
   */
  id: string;
  retakes: number;
  last?: RetakeHint;
  at: number;
}

const KEY = 'truescan.scan';
/** The server's own window: photos further apart than this are separate scans (backend scan_attempts.py). */
const MAX_AGE_MS = 15 * 60 * 1000;

/** Used only where the browser blocks the tab's storage: the scan is then followed until a reload. */
let scan: CurrentScan | null = null;

const optional = (value: unknown, type: 'number' | 'string') => value === undefined || typeof value === type;

function isScan(value: unknown): value is CurrentScan {
  if (typeof value !== 'object' || value === null) return false;
  const { id, retakes, last, at } = value as Partial<CurrentScan>;
  if (typeof id !== 'string' || typeof retakes !== 'number' || typeof at !== 'number') return false;
  if (last === undefined) return true;
  if (typeof last !== 'object' || last === null || typeof last.advice !== 'string') return false;
  return optional(last.tryNo, 'number') && optional(last.maxTries, 'number') && optional(last.reason, 'string');
}

function stored(): CurrentScan | null {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    return isScan(raw) ? raw : null;
  } catch {
    return null;
  }
}

function keep(next: CurrentScan): CurrentScan {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(next));
    scan = null;
  } catch {
    scan = next;
  }
  return next;
}

function current(): CurrentScan | null {
  const found = scan ?? stored();
  const age = found ? Date.now() - found.at : 0;
  return found && age >= 0 && age <= MAX_AGE_MS ? found : null;
}

const currentOrNew = () => current() ?? { id: makeId(), retakes: 0, at: Date.now() };

export function scanSessionId(): string {
  return keep({ ...currentOrNew(), at: Date.now() }).id;
}

function makeId(): string {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `s_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The server asked for another photo: what it said is shown where that photo is taken. */
export function noteRetake({ advice, tryNo, maxTries, reason }: RetakeHint): void {
  const now = currentOrNew();
  keep({ ...now, retakes: now.retakes + 1, last: { advice, tryNo, maxTries, reason }, at: Date.now() });
}

/** The scan has its answer, or another product is being checked: the next photo starts a new scan. */
export function endScan(): void {
  scan = null;
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing kept, nothing to clear.
  }
}

export function retakesSoFar(): number {
  return current()?.retakes ?? 0;
}

/** What to change for the photo about to be taken, when the last one of this scan was sent back. */
export function lastRetake(): RetakeHint | null {
  return current()?.last ?? null;
}
