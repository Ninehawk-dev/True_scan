import { afterEach, describe, expect, it, vi } from 'vitest';
import { CalibrationError, fetchSummary, setStoredPasscode, storedPasscode, submitScan } from './calibrationService';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

vi.mock('../lib/preparePhoto', () => ({ preparePhoto: async (blob: Blob) => blob }));

describe('calibration service', () => {
  it('remembers the passcode on this device only', () => {
    expect(storedPasscode()).toBeNull();
    setStoredPasscode('code-123');
    expect(storedPasscode()).toBe('code-123');
    setStoredPasscode(null);
    expect(storedPasscode()).toBeNull();
  });

  it('sends the passcode with every request', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ model: {}, total: 0, scans: [] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    setStoredPasscode('code-123');
    await fetchSummary();
    const init = fetchMock.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>)['x-calibration-passcode']).toBe('code-123');
  });

  it('says plainly when the passcode is wrong', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Wrong calibration passcode.' }), { status: 401 })));
    await expect(fetchSummary('nope')).rejects.toMatchObject({ status: 401, message: 'Wrong calibration passcode.' });
  });

  it('sends the photo with the label the tester chose', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify({ scan: {}, engine: {}, calibrated: {}, model: {} }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    setStoredPasscode('code-123');
    await submitScan(new Blob(['x'], { type: 'image/jpeg' }), 'counterfeit');
    const body = fetchMock.mock.calls[0]![1]!.body as FormData;
    expect(body.get('truth')).toBe('counterfeit');
    expect(body.get('captured')).toBeInstanceOf(Blob);
    expect(String(fetchMock.mock.calls[0]![0])).toContain('/api/calibration/scans');
  });

  it('explains an unreachable engine', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const error = await fetchSummary('code').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CalibrationError);
    expect((error as CalibrationError).status).toBe(0);
  });
});
