import type { RetakeReason } from './types';

/**
 * The engine asked for another photo (blurry, too far, glare, grids unclear): not a verdict yet.
 * Carries the server's reason and which try this was, so the screen can say what to change and
 * how many tries are left.
 */
export class RetakeError extends Error {
  readonly reason?: RetakeReason;
  readonly tryNo?: number;
  readonly maxTries?: number;

  constructor(message: string, detail: { reason?: RetakeReason; tryNo?: number; maxTries?: number } = {}) {
    super(message);
    this.name = 'RetakeError';
    this.reason = detail.reason;
    this.tryNo = detail.tryNo;
    this.maxTries = detail.maxTries;
  }
}

/** After this many retakes in a row, the phone's own camera app is offered. */
export const TRIES_BEFORE_CAMERA_APP = 2;

let retakesInARow = 0;
let sessionId: string | null = null;

/**
 * A random id for the current scan. Every photo of one scan carries it, so the server judges them
 * together and ends the scan with one answer. It names nothing about the person or the phone.
 */
export function scanSessionId(): string {
  if (!sessionId) sessionId = makeId();
  return sessionId;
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

export function noteRetake(): void {
  retakesInARow++;
}

/** A photo the engine could judge resets the count, and the next photo starts a new scan. */
export function notePhotoChecked(): void {
  retakesInARow = 0;
  sessionId = null;
}

export function retakesSoFar(): number {
  return retakesInARow;
}
