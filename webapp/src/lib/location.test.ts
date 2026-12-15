import { afterEach, describe, expect, it } from 'vitest';
import {
  locationChoice,
  locationConsentSettled,
  locationForScan,
  needsLocationConsent,
  requestLocationPermission,
  setLocationChoice,
} from './location';

const originalGeolocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');

function stubGps(outcome: 'success' | 'denied', permission: PermissionState = 'prompt') {
  let prompts = 0;
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
        prompts++;
        if (outcome === 'success') {
          ok({ coords: { latitude: 22.719568, longitude: 75.857727, accuracy: 8.4 } } as GeolocationPosition);
        } else {
          fail({ code: 1, PERMISSION_DENIED: 1 } as GeolocationPositionError);
        }
      },
    },
  });
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: { query: () => Promise.resolve({ state: permission }) },
  });
  return () => prompts;
}

afterEach(() => {
  for (const [name, descriptor] of [['geolocation', originalGeolocation], ['permissions', originalPermissions]] as const) {
    if (descriptor) Object.defineProperty(navigator, name, descriptor);
    else Reflect.deleteProperty(navigator, name);
  }
});

describe('location, asked once per device', () => {
  it('never asks on a device without GPS', async () => {
    expect(locationConsentSettled()).toBe(true);
    expect(await needsLocationConsent()).toBe(false);
    expect(await locationForScan(50)).toEqual({ status: 'unavailable' });
  });

  it('asks the first time, then shares every scan without asking again', async () => {
    stubGps('success');
    expect(await needsLocationConsent()).toBe(true);
    requestLocationPermission();
    expect(await locationForScan(200)).toEqual({ status: 'shared', position: { lat: 22.719568, lng: 75.857727, accuracyM: 8 } });
    expect(locationChoice()).toBe('allowed');
    expect(locationConsentSettled()).toBe(true);
    expect(await needsLocationConsent()).toBe(false);
    expect((await locationForScan(200)).status).toBe('shared');
  });

  it('remembers "scan without location" and never reads GPS', async () => {
    const prompts = stubGps('success');
    setLocationChoice('declined');
    expect(await needsLocationConsent()).toBe(false);
    expect(await locationForScan(200)).toEqual({ status: 'declined' });
    expect(prompts()).toBe(0);
  });

  it('records a browser-level refusal as declined', async () => {
    stubGps('denied');
    requestLocationPermission();
    expect(await locationForScan(200)).toEqual({ status: 'declined' });
    expect(locationChoice()).toBe('declined');
  });

  it("follows the browser's existing answer instead of asking", async () => {
    stubGps('success', 'granted');
    expect(await needsLocationConsent()).toBe(false);
    expect(locationChoice()).toBe('allowed');
  });
});
