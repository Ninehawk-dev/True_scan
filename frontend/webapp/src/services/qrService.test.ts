import { afterEach, describe, expect, it, vi } from 'vitest';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function load(baseUrl: string) {
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL', baseUrl);
  return import('./qrService');
}

afterEach(() => vi.unstubAllEnvs());

describe('qr service', () => {
  it('posts the location with the check and maps the facts', async () => {
    const { checkQr } = await load('https://engine.test/');
    const fetchImpl = vi.fn(() =>
      Promise.resolve(json({
        state: 'registered', serial: 'AC0001', brand_name: 'Acme', times_checked: 2, first_check: false,
        product: { name: 'Face Serum', brand: 'Acme', volume: '30 ml', batch_no: 'B-2', mfg_date: '2026-09-01', expiry_date: '2028-09-01', origin: 'India' },
      })),
    );
    const result = await checkQr('ABCDEFGHIJKLMNOPQRST', { status: 'shared', position: { lat: 22.7, lng: 75.8, accuracyM: 9 } }, fetchImpl as unknown as typeof fetch);

    const [url, init] = (fetchImpl.mock.calls[0] ?? []) as unknown as [string, RequestInit];
    expect(url).toBe('https://engine.test/api/q/ABCDEFGHIJKLMNOPQRST');
    expect(JSON.parse(String(init.body))).toEqual({ location_status: 'shared', lat: 22.7, lng: 75.8, accuracy_m: 9 });
    expect(result).toMatchObject({ state: 'registered', serial: 'AC0001', timesChecked: 2, firstCheck: false });
    expect(result.product).toMatchObject({ name: 'Face Serum', batchNo: 'B-2' });
  });

  it('sends only the reason when there is no position, and treats an unknown state as not registered', async () => {
    const { checkQr } = await load('https://engine.test');
    const fetchImpl = vi.fn(() => Promise.resolve(json({ state: 'something-new' })));
    const result = await checkQr('X', { status: 'declined' }, fetchImpl as unknown as typeof fetch);
    expect(JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body))).toEqual({ location_status: 'declined' });
    expect(result.state).toBe('not_registered');
  });

  it('keeps a label that is not active yet apart from one it does not know', async () => {
    const { checkQr } = await load('https://engine.test');
    const answer = () => Promise.resolve(json({ state: 'not_active', serial: 'AC0001' }));
    expect(await checkQr('X', undefined, answer as unknown as typeof fetch)).toMatchObject({ state: 'not_active', serial: 'AC0001' });
  });

  it('turns a rate limit and a server error into plain messages', async () => {
    const { checkQr } = await load('https://engine.test');
    await expect(checkQr('X', undefined, (() => Promise.resolve(json({}, 429))) as unknown as typeof fetch)).rejects.toThrow(/Too many checks/);
    await expect(checkQr('X', undefined, (() => Promise.resolve(json({}, 500))) as unknown as typeof fetch)).rejects.toThrow(/couldn't check/);
  });

  it('says so when no engine is connected', async () => {
    const { checkQr } = await load('');
    await expect(checkQr('X', undefined)).rejects.toThrow(/engine/);
  });
});
