import type { LocationReading } from './types';

/** What the browser says about location for this site. `unsupported`: this phone has no location at all. */
export type PermissionState = 'granted' | 'prompt' | 'denied' | 'unsupported';

/**
 * How long to wait for the phone's position once it is allowed to give one. The clock starts after the
 * shopper answers the browser's question, so reading the box does not use it up.
 */
export const LOCATION_FIX_MS = 8000;
/** The longest a scan screen waits for a position that is still being fetched. */
export const LOCATION_WAIT_MS = 10000;
/** A backstop in case the browser never answers its own prompt. */
const LOCATION_GIVE_UP_MS = 45000;

/** `shared` holds until the page is reloaded, `skipped` for the scan going on. */
export type LocationAnswer = 'shared' | 'skipped';
let answered: LocationAnswer | null = null;
/** What the browser last said about this site. */
let known: PermissionState | null = null;

const hasGeolocation = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

/** False on a phone or browser with no location at all: there is nothing to ask. */
export const locationSupported = hasGeolocation;

/** The browser's answer for this site, without asking the shopper anything. */
export async function locationPermission(): Promise<PermissionState> {
  if (!hasGeolocation()) return 'unsupported';
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    known = status.state;
    return status.state;
  } catch {
    // Permissions API unavailable (older Safari): the only way to find out is to ask.
    return 'prompt';
  }
}

/** What the shopper already answered, so one scan doesn't ask twice. */
export const locationAnswer = (): LocationAnswer | null => answered;

/** The answer no longer counts: a skip is for one scan, and the next one asks again. */
export function forgetLocationAnswer(answer: LocationAnswer): void {
  if (answered === answer) answered = null;
}

/** Nothing is left to ask, so the phone's camera may open straight from the tap that starts a scan. */
export function locationSettled(): boolean {
  return !hasGeolocation() || answered !== null || known === 'granted';
}

// The browser's error codes. Spelled out because they are fixed by the standard and some test doubles omit the names.
const DENIED = 1;
const TIMED_OUT = 3;

/** Read the phone's position. The browser asks the shopper first if it hasn't been told yet. */
function readPosition(): Promise<LocationReading> {
  if (!hasGeolocation()) return Promise.resolve({ status: 'unavailable' });
  return new Promise((resolve) => {
    let settled = false;
    const finish = (reading: LocationReading) => {
      if (settled) return;
      settled = true;
      clearTimeout(backstop);
      // An answer that comes after the shopper went on without location does not undo that choice.
      if (reading.status === 'shared' && answered !== 'skipped') answered = 'shared';
      else if (reading.status === 'declined') forgetLocationAnswer('shared');
      resolve(reading);
    };
    const backstop = setTimeout(() => finish({ status: 'timeout' }), LOCATION_GIVE_UP_MS);
    navigator.geolocation.getCurrentPosition(
      (position) =>
        finish({
          status: 'shared',
          position: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyM: Math.round(position.coords.accuracy),
          },
        }),
      (error) => finish({ status: error.code === DENIED ? 'declined' : error.code === TIMED_OUT ? 'timeout' : 'unavailable' }),
      { enableHighAccuracy: true, timeout: LOCATION_FIX_MS, maximumAge: 60000 },
    );
  });
}

let pendingFix: Promise<LocationReading> | null = null;

/** Start getting a position now (this is what makes the browser ask), so it is ready when the photo uploads. */
export function startLocationFix(): Promise<LocationReading> {
  forgetLocationAnswer('skipped');
  pendingFix = readPosition();
  return pendingFix;
}

/** The shopper chose to go on without location for this scan. It is still recorded, as "declined". */
export function skipLocation(): void {
  answered = 'skipped';
  pendingFix = null;
}

/** The position for this scan, or why there isn't one, within `waitMs`. */
export function locationForScan(waitMs = LOCATION_WAIT_MS): Promise<LocationReading> {
  // After a skip the browser must not be asked: its question would open over the check.
  const pending = pendingFix ?? (answered === 'skipped' ? Promise.resolve<LocationReading>({ status: 'declined' }) : readPosition());
  pendingFix = null;
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<LocationReading>((resolve) => {
    timer = setTimeout(() => resolve({ status: 'timeout' }), waitMs);
  });
  return Promise.race([pending, late]).finally(() => clearTimeout(timer));
}
