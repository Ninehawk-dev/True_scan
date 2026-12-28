import { afterEach, describe, expect, it } from 'vitest';
import { forgetLocationAnswer, locationForScan, locationPermission, locationSettled, skipLocation, startLocationFix } from './location';

const originalGeolocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');

type Outcome = 'success' | 'denied' | 'timeout' | 'unavailable' | 'never';

function stubGps(outcome: Outcome, permission: PermissionState | 'throws' = 'prompt') {
  let prompts = 0;
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
        prompts++;
        if (outcome === 'success') {
          ok({ coords: { latitude: 22.719568, longitude: 75.857727, accuracy: 8.4 } } as GeolocationPosition);
        } else if (outcome === 'denied') {
          fail({ code: 1 } as GeolocationPositionError);
        } else if (outcome === 'timeout') {
          fail({ code: 3 } as GeolocationPositionError);
        } else if (outcome === 'unavailable') {
          fail({ code: 2 } as GeolocationPositionError);
        }
      },
    },
  });
  Object.defineProperty(navigator, 'permissions', {
    configurable: true,
    value: {
      query: () => (permission === 'throws' ? Promise.reject(new Error('unsupported')) : Promise.resolve({ state: permission })),
    },
  });
  return () => prompts;
}

afterEach(() => {
  forgetLocationAnswer('shared');
  forgetLocationAnswer('skipped');
  for (const [name, descriptor] of [['geolocation', originalGeolocation], ['permissions', originalPermissions]] as const) {
    if (descriptor) Object.defineProperty(navigator, name, descriptor);
    else Reflect.deleteProperty(navigator, name);
  }
});

describe('location, asked on every scan', () => {
  it('has nothing to ask on a phone without location', async () => {
    expect(await locationPermission()).toBe('unsupported');
    expect(await locationForScan(50)).toEqual({ status: 'unavailable' });
  });

  it("reports the browser's answer, and treats a browser that can't say as not yet asked", async () => {
    stubGps('success', 'granted');
    expect(await locationPermission()).toBe('granted');
    stubGps('success', 'denied');
    expect(await locationPermission()).toBe('denied');
    stubGps('success', 'throws');
    expect(await locationPermission()).toBe('prompt');
  });

  it('shares the position for the scan that started the fix', async () => {
    stubGps('success');
    expect(await startLocationFix()).toEqual({ status: 'shared', position: { lat: 22.719568, lng: 75.857727, accuracyM: 8 } });
    expect((await locationForScan(200)).status).toBe('shared');
  });

  it('keeps no memory of a refusal: the next scan asks again', async () => {
    const prompts = stubGps('denied');
    expect(await startLocationFix()).toEqual({ status: 'declined' });
    expect(await startLocationFix()).toEqual({ status: 'declined' });
    expect(prompts()).toBe(2);
  });

  it('tells a phone that gave no position apart from a shopper who said no', async () => {
    stubGps('timeout');
    expect(await startLocationFix()).toEqual({ status: 'timeout' });
    stubGps('unavailable');
    expect(await startLocationFix()).toEqual({ status: 'unavailable' });
  });

  it('records "continue without location" as declined for that scan only, without reading GPS', async () => {
    const prompts = stubGps('success');
    skipLocation();
    expect(await locationForScan(200)).toEqual({ status: 'declined' });
    expect(prompts()).toBe(0);
    // Another photo of the same scan: the browser's question must not open over the check.
    expect(await locationForScan(200)).toEqual({ status: 'declined' });
    expect(prompts()).toBe(0);
    // That scan has its answer: the next one reads the position again.
    forgetLocationAnswer('skipped');
    expect((await locationForScan(200)).status).toBe('shared');
    expect(prompts()).toBe(1);
  });

  it("is settled, so a tap may open the phone's camera, only when nothing is left to ask", async () => {
    stubGps('denied', 'prompt');
    await locationPermission();
    expect(locationSettled()).toBe(false);
    await startLocationFix();
    expect(locationSettled()).toBe(false);
    skipLocation();
    expect(locationSettled()).toBe(true);
    forgetLocationAnswer('skipped');
    stubGps('success', 'granted');
    await locationPermission();
    expect(locationSettled()).toBe(true);
  });

  it('stops waiting for a position that is slow to come and reports a timeout', async () => {
    stubGps('never');
    expect(await locationForScan(30)).toEqual({ status: 'timeout' });
  });
});
