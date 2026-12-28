import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCalibratedVerificationService } from './calibratedVerificationService';
import { setStoredPasscode } from './calibrationService';

vi.mock('../lib/preparePhoto', () => ({ preparePhoto: async (blob: Blob) => blob }));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

const engineReply = {
  id: 0,
  pattern_id: 7,
  pattern_serial: 'BH-123400004',
  product: { name: 'Cap Seal', brand: 'NINEHAWK', batch_no: 'B-10', mfg_date: '2026-09-01', expiry_date: '2027-09-01', origin: 'India', description: 'x' },
  scan_count: 3,
  brand_name: 'NINEHAWK',
  offer: null,
  verdict: 'AUTHENTIC',
  state: 'registered',
  confidence: 0.91,
  retake_requested: false,
  retake_reasons: [],
};

describe('calibrated verification service', () => {
  it('verifies against the calibration, with the passcode, and keeps the shopper result shape', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(engineReply), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    setStoredPasscode('code-123');
    const service = createCalibratedVerificationService('https://engine.test');

    const result = await service.verifyImage(new Blob(['p'], { type: 'image/jpeg' }));
    expect(result.verdict).toBe('registered');
    expect(result.code).toBe('BH-123400004');
    expect(result.product?.name).toBe('Cap Seal');
    expect(result.scanCount).toBe(3);

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe('https://engine.test/api/calibration/verify');
    expect((init!.headers as Record<string, string>)['x-calibration-passcode']).toBe('code-123');
    expect((init!.body as FormData).get('session_id')).toMatch(/^s_/);
  });

  it('asks for another photo, and calls a copy a copy, as the shopper scanner does', async () => {
    const answer = (body: object) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status: 200 })));
    const service = createCalibratedVerificationService('https://engine.test');
    answer({ retake_requested: true, retake_reasons: [], reason: 'print_pale', try: 1, max_tries: 3 });
    await expect(service.verifyImage(new Blob(['p']))).rejects.toThrow(/^Photo 2 of 3/);
    answer({ ...engineReply, state: 'not_confirmed', reason: 'print_pale' });
    expect(await service.verifyImage(new Blob(['p']))).toMatchObject({ state: 'not_confirmed', reason: 'print_pale' });
  });

  it('never calls the shopper endpoint', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      new Response(JSON.stringify(engineReply), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    setStoredPasscode('code-123');
    await createCalibratedVerificationService('https://engine.test').verifyImage(new Blob(['p']));
    expect(fetchMock.mock.calls.every(([url]) => !String(url).endsWith('/api/verify'))).toBe(true);
  });

  it('explains an expired passcode instead of failing silently', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Wrong calibration passcode.' }), { status: 401 })));
    setStoredPasscode('stale');
    await expect(createCalibratedVerificationService('https://engine.test').verifyImage(new Blob(['p']))).rejects.toThrow(/passcode/i);
  });
});
