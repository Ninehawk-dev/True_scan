import type { LocationReading } from './types';

export type LocationChoice = 'allowed' | 'declined';

const CHOICE_KEY = 'truescan.locationChoice';

/** How long an upload waits for a GPS fix before going ahead without one. */
export const LOCATION_WAIT_MS = 4000;

export function locationChoice(): LocationChoice | null {
  try {
    const value = localStorage.getItem(CHOICE_KEY);
    return value === 'allowed' || value === 'declined' ? value : null;
  } catch {
    return null;
  }
}

export function setLocationChoice(choice: LocationChoice): void {
  try {
    localStorage.setItem(CHOICE_KEY, choice);
  } catch {
    // Storage blocked: the notice may show again on this device.
  }
}

const hasGeolocation = () => typeof navigator !== 'undefined' && 'geolocation' in navigator;

/** True when nothing is left to ask: this device answered before, or it has no GPS at all. */
export function locationConsentSettled(): boolean {
  return locationChoice() !== null || !hasGeolocation();
}

/**
 * Whether to show the consent notice. It's shown once per device; if the
 * browser has already allowed or blocked location for this site, that answer
 * is remembered instead of asking.
 */
export async function needsLocationConsent(): Promise<boolean> {
  if (locationConsentSettled()) return false;
  try {
    const status = await navigator.permissions.query({ name: 'geolocation' });
    if (status.state === 'granted') {
      setLocationChoice('allowed');
      return false;
    }
    if (status.state === 'denied') {
      setLocationChoice('declined');
      return false;
    }
  } catch {
    // Permissions API unavailable: ask.
  }
  return true;
}

function readPosition(): Promise<LocationReading> {
  if (!hasGeolocation()) return Promise.resolve({ status: 'unavailable' });
  if (locationChoice() !== 'allowed') return Promise.resolve({ status: 'declined' });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) =>
        resolve({
          status: 'shared',
          position: {
            lat: position.coords.latitude,
            lng: position.coords.longitude,
            accuracyM: Math.round(position.coords.accuracy),
          },
        }),
      (error) => {
        if (error.code === error.PERMISSION_DENIED) {
          setLocationChoice('declined');
          resolve({ status: 'declined' });
        } else {
          resolve({ status: 'unavailable' });
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

let pendingFix: Promise<LocationReading> | null = null;

/** Start getting a position now, so it's ready by the time the photo uploads. */
export function startLocationFix(): void {
  pendingFix = readPosition();
}

/** Remember "allowed" for this device and trigger the browser's own permission prompt. */
export function requestLocationPermission(): void {
  setLocationChoice('allowed');
  startLocationFix();
}

/** The position for this scan, or why there isn't one, within `waitMs`. */
export function locationForScan(waitMs = LOCATION_WAIT_MS): Promise<LocationReading> {
  const pending = pendingFix ?? readPosition();
  pendingFix = null;
  const choice = locationChoice();
  const fallback: LocationReading = { status: choice === 'declined' ? 'declined' : 'unavailable' };
  return Promise.race([pending, new Promise<LocationReading>((resolve) => setTimeout(() => resolve(fallback), waitMs))]);
}
