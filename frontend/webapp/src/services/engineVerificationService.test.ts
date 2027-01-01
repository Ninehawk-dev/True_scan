import { describe, expect, it, vi } from 'vitest';
import { memoryHistory } from '../test/memoryHistory';
import {
  VERIFY_TIMEOUT_MS,
  createEngineVerificationService,
  retakeMessage,
  toVerificationResult,
} from './engineVerificationService';
import { endScan, RetakeError, scanSessionId } from '../lib/retakes';
import { noteCapture } from '../lib/captureNote';
import { clearQrLink, linkScanToQr } from '../lib/qrLink';

const BASE = 'https://engine.test/';
const PRODUCT = {
  name: 'Real Serum',
  brand: 'Real Brand',
  volume: '30 ml',
  batch_no: 'B-1',
  mfg_date: '2026-09-01',
  expiry_date: '2027-09-01',
  mrp: null,
  origin: 'Pune, IN',
  description: 'From the engine.',
  fssai_license: '12345678901234',
};
const VERIFY = { id: 7, pattern_id: 4, pattern_serial: 'SN-4', verdict: 'AUTHENTIC', state: 'registered', scan_count: 1, retake_requested: false, product: PRODUCT };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function setup(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => Promise.resolve(respond(String(input), init)));
  const history = memoryHistory();
  const service = createEngineVerificationService({ baseUrl: BASE, history, fetchImpl, now: () => new Date('2026-09-13T10:00:00Z') });
  return { service, history, fetchImpl };
}

describe('engine verification service', () => {
  it('uploads the photo and maps a registered result with the real product', async () => {
    const { service, history, fetchImpl } = setup(() => json(VERIFY));
    const result = await service.verifyImage(new Blob(['jpeg'], { type: 'image/jpeg' }));

    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('https://engine.test/api/verify');
    expect(init?.method).toBe('POST');
    expect((init?.body as FormData).get('captured')).toBeInstanceOf(Blob);

    expect(result).toMatchObject({ code: 'SN-4', verdict: 'registered', state: 'registered', firstScan: true, scanCount: 1, flags: [] });
    expect(result.product).toMatchObject({ id: '4', name: 'Real Serum', batchNo: 'B-1', fssaiLicense: '12345678901234' });
    expect(result.product?.mrp).toBeUndefined();
    expect(history.read().map((r) => [r.code, r.verdict, r.productName])).toEqual([['SN-4', 'registered', 'Real Serum']]);
  });

  it('sends the scan location and keeps a brand offer only on registered results', async () => {
    const offer = { id: 3, brand_name: 'NINEHAWK', headline: '10% off', coupon_code: 'GENUINE10', cta_url: 'https://shop.example' };
    const { service, fetchImpl } = setup(() => json({ ...VERIFY, offer }));
    const result = await service.verifyImage(new Blob(['jpeg']), {
      status: 'shared',
      position: { lat: 22.719568, lng: 75.857727, accuracyM: 8 },
    });
    const form = fetchImpl.mock.calls[0]?.[1]?.body as FormData;
    expect([form.get('location_status'), form.get('lat'), form.get('lng'), form.get('accuracy_m')]).toEqual([
      'shared',
      '22.719568',
      '75.857727',
      '8',
    ]);
    expect(result.offer).toEqual({ id: '3', brandName: 'NINEHAWK', headline: '10% off', couponCode: 'GENUINE10', ctaUrl: 'https://shop.example', message: undefined });
    expect(toVerificationResult({ ...VERIFY, verdict: 'SUSPICIOUS', state: 'not_confirmed', offer }).offer).toBeUndefined();
    expect(toVerificationResult({ ...VERIFY, offer: { ...offer, cta_url: 'javascript:alert(1)' } }).offer?.ctaUrl).toBeUndefined();
  });

  it('sends how the camera took the photo with that photo only', async () => {
    const { service, fetchImpl } = setup(() => json(VERIFY));
    noteCapture('path=still auto torch=on(1.40)');
    await service.verifyImage(new Blob(['jpeg']));
    await service.verifyImage(new Blob(['jpeg']));
    expect((fetchImpl.mock.calls[0]?.[1]?.body as FormData).get('notes')).toBe('path=still auto torch=on(1.40)');
    expect((fetchImpl.mock.calls[1]?.[1]?.body as FormData).get('notes')).toBeNull();
  });

  it('keeps the note with a photo that got no answer, for when it is sent again', async () => {
    const answers = [() => { throw new TypeError('Failed to fetch'); }, () => json({}, 500), () => json(VERIFY)];
    const { service, fetchImpl } = setup(() => answers.shift()!());
    noteCapture('path=app');
    await expect(service.verifyImage(new Blob(['jpeg']))).rejects.toThrow(/No internet connection/);
    await expect(service.verifyImage(new Blob(['jpeg']))).rejects.toThrow(/wrong on our side/);
    await service.verifyImage(new Blob(['jpeg']));
    expect(fetchImpl.mock.calls.map(([, init]) => (init?.body as FormData).get('notes'))).toEqual(['path=app', 'path=app', 'path=app']);
  });

  it('sends the QR a scan was started from until that scan has its answer', async () => {
    clearQrLink();
    const answers = [{ retake_requested: true, retake_reasons: [], reason: 'photo_soft', try: 1, max_tries: 3 }, VERIFY, VERIFY];
    const { service, fetchImpl } = setup(() => json(answers.shift()));
    const token = (call: number) => (fetchImpl.mock.calls[call]?.[1]?.body as FormData).get('qr_token');

    linkScanToQr('ABCDEFGHIJKLMNOPQRST');
    await expect(service.verifyImage(new Blob(['jpeg']))).rejects.toBeInstanceOf(RetakeError);
    await service.verifyImage(new Blob(['jpeg']));        // the retake of the same scan: still linked
    await service.verifyImage(new Blob(['jpeg']));        // a new scan, not started from a QR
    expect([token(0), token(1), token(2)]).toEqual(['ABCDEFGHIJKLMNOPQRST', 'ABCDEFGHIJKLMNOPQRST', null]);
  });

  it('keeps the reason when the QR and the SecureCode are from two labels', () => {
    const result = toVerificationResult({ ...VERIFY, state: 'not_confirmed', reason: 'codes_differ' });
    expect(result).toMatchObject({ verdict: 'suspicious', state: 'not_confirmed', reason: 'codes_differ' });
  });

  it('marks a scan without location and counts offer events best-effort', async () => {
    const { service, fetchImpl } = setup((url) => (url.endsWith('/events') ? json({ ok: true }) : json(VERIFY)));
    await service.verifyImage(new Blob(['jpeg']), { status: 'declined' });
    const form = fetchImpl.mock.calls[0]?.[1]?.body as FormData;
    expect(form.get('location_status')).toBe('declined');
    expect(form.get('lat')).toBeNull();
    await service.trackOffer('3', 'click');
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('https://engine.test/api/offers/3/events');
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toEqual({ type: 'click' });
    const offline = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(offline.service.trackOffer('3', 'view')).resolves.toBeUndefined();
  });

  it('maps every answer that is not registered to a cautious state, never to "fake"', async () => {
    for (const state of ['not_confirmed', 'not_active', 'withdrawn'] as const) {
      const result = toVerificationResult({ ...VERIFY, verdict: 'SUSPICIOUS', state, scan_count: 3 });
      expect(result).toMatchObject({ verdict: 'suspicious', state, firstScan: false, scanCount: 3 });
      expect(result.flags.join(' ')).not.toMatch(/fake|counterfeit|genuine/i);
      expect(result.offer).toBeUndefined();
    }
  });

  it('treats a state it does not know as not confirmed, and passes the many-checks flag on', () => {
    expect(toVerificationResult({ ...VERIFY, state: 'something_new' })).toMatchObject({ verdict: 'suspicious', state: 'not_confirmed' });
    expect(toVerificationResult({ ...VERIFY, many_checks: true }).manyChecks).toBe(true);
    expect(toVerificationResult(VERIFY).manyChecks).toBe(false);
  });

  it('passes on that other scans of the label looked like copies, and nothing else counts as that', () => {
    expect(toVerificationResult({ ...VERIFY, flagged: true }).flagged).toBe(true);
    expect(toVerificationResult({ ...VERIFY, flagged: 'yes' }).flagged).toBe(false);
    expect(toVerificationResult(VERIFY).flagged).toBe(false);
  });

  it('treats a SecureCode with no registered pattern as not_found', () => {
    const result = toVerificationResult({ ...VERIFY, pattern_id: null, pattern_serial: null, product: null });
    expect(result).toMatchObject({ verdict: 'not_found', state: 'not_registered', code: 'unregistered-7' });
    expect(result.product).toBeUndefined();
  });

  it('keeps an unreadable label as "could not confirm", with the server\'s reason', () => {
    const result = toVerificationResult({
      ...VERIFY, pattern_id: null, pattern_serial: null, product: null, state: 'not_confirmed', reason: 'colours_missing',
    });
    expect(result).toMatchObject({ verdict: 'suspicious', state: 'not_confirmed', reason: 'colours_missing', code: 'unread-7' });
    const unknown = toVerificationResult({ ...VERIFY, state: 'not_confirmed', reason: 'made_up' });
    expect(unknown.reason).toBeUndefined();
  });

  it('carries the reason on a matched label that could not be confirmed', () => {
    const result = toVerificationResult({ ...VERIFY, state: 'not_confirmed', reason: 'print_mismatch' });
    expect(result).toMatchObject({ verdict: 'suspicious', state: 'not_confirmed', reason: 'print_mismatch' });
  });

  it('sends one session id for every photo of a scan, and a new one after an answer', async () => {
    endScan();
    const forms: FormData[] = [];
    const { service } = setup((_url, init) => {
      forms.push(init?.body as FormData);
      return json({ retake_requested: true, retake_reasons: [], reason: 'photo_soft', try: forms.length, max_tries: 3 });
    });
    await expect(service.verifyImage(new Blob())).rejects.toThrow(
      'Photo 2 of 3. The photo is out of focus. Hold the phone a little further away, wait until the label looks sharp, and keep it steady.',
    );
    const error: unknown = await service.verifyImage(new Blob()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RetakeError);
    expect(error).toMatchObject({ reason: 'photo_soft', tryNo: 2, maxTries: 3 });
    const first = forms[0]?.get('session_id');
    expect(first).toMatch(/^s_[0-9a-f]{32}$/);
    expect(forms[1]?.get('session_id')).toBe(first);
    endScan();
    expect(scanSessionId()).not.toBe(first);
  });

  it('turns a retake request into a specific try-again error, without recording a scan', async () => {
    const { service, history } = setup(() => json({ ...VERIFY, retake_requested: true, retake_reasons: ['is_blurry', 'is_low_light'] }));
    await expect(service.verifyImage(new Blob())).rejects.toThrow("The photo couldn't be checked: the photo is blurry, the light is low.");
    await expect(service.verifyImage(new Blob())).rejects.toBeInstanceOf(RetakeError);
    expect(history.read()).toEqual([]);
    expect(retakeMessage([])).toMatch(/couldn't be checked clearly/);
  });

  it('explains an unreadable photo (422) and a network failure', async () => {
    await expect(setup(() => json({ detail: { error: 'DM decode failed' } }, 422)).service.verifyImage(new Blob())).rejects.toThrow(
      /find the SecureCode/,
    );
    const offline = setup(() => {
      throw new TypeError('Failed to fetch');
    });
    await expect(offline.service.verifyImage(new Blob())).rejects.toThrow(/No internet connection/);
  });

  it('gives up on a verification that hangs, with a clear message', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
          }),
      );
      const service = createEngineVerificationService({ baseUrl: BASE, history: memoryHistory(), fetchImpl });
      const pending = expect(service.verifyImage(new Blob())).rejects.toThrow('This is taking too long');
      await vi.advanceTimersByTimeAsync(VERIFY_TIMEOUT_MS);
      await pending;
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells an unopenable file apart from a photo with no SecureCode in it', async () => {
    const unopenable = setup(() => json({ detail: { error: 'Cannot load image: uploads/capture.jpg' } }, 422));
    await expect(unopenable.service.verifyImage(new Blob())).rejects.toThrow("That photo couldn't be opened");
  });

  it('loads a product by pattern id, and 404s cleanly', async () => {
    const { service } = setup((url) =>
      url.endsWith('/api/products/4') ? json({ pattern_id: 4, serial_number: 'SN-4', product: PRODUCT }) : json({ detail: 'Product not found' }, 404),
    );
    expect((await service.getProduct('4')).name).toBe('Real Serum');
    expect(await service.getJourney('4')).toEqual([{ date: '2026-09-01', title: 'Manufactured', location: 'Pune, IN', done: true }]);
    await expect(service.getProduct('99')).rejects.toThrow('Product not found');
  });

  it('files reports and warranties with the engine', async () => {
    const { service, fetchImpl } = setup((url, init) => {
      if (url.endsWith('/api/reports')) return json({ ref: 'TS-RP-00001' });
      const body = JSON.parse(String(init?.body)) as { purchase_date: string };
      return body.purchase_date > '2026-09-13'
        ? json({ detail: [{ loc: ['body'], msg: "Value error, purchase_date can't be in the future" }] }, 422)
        : json({ ok: true });
    });

    expect(await service.submitReport({ code: 'SN-4', issueType: 'Looks fake', store: 'Shop' })).toEqual({ ref: 'TS-RP-00001', photosKept: 0 });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({ code: 'SN-4', issue_type: 'Looks fake', store: 'Shop' });

    const warranty = { productId: '4', name: 'Asha', email: 'asha@example.com', purchaseDate: '2026-09-01' };
    await expect(service.registerWarranty(warranty)).resolves.toEqual({ ok: true });
    expect(JSON.parse(String(fetchImpl.mock.calls[1]?.[1]?.body))).toMatchObject({ pattern_id: 4, purchase_date: '2026-09-01' });
    await expect(service.registerWarranty({ ...warranty, purchaseDate: '2026-12-01' })).rejects.toThrow(
      "purchase_date can't be in the future",
    );
  });

  it('sends the product in words and the photos with a report, and says how many photos arrived', async () => {
    const { service, fetchImpl } = setup(() => json({ ref: 'TS-RP-00002', photos: 1, to_brand: false }));
    const photos = [new File(['one'], 'a.jpg', { type: 'image/jpeg' }), new File(['two'], 'b.png', { type: 'image/png' })];
    const sent = await service.submitReport({ product: 'Blue syrup, Acme', issueType: 'Other', photos });
    expect(sent).toEqual({ ref: 'TS-RP-00002', photosKept: 1, toBrand: false });
    expect(JSON.parse(String(fetchImpl.mock.calls[0]?.[1]?.body))).toEqual({
      product: 'Blue syrup, Acme',
      issue_type: 'Other',
      photos: [`data:image/jpeg;base64,${btoa('one')}`, `data:image/png;base64,${btoa('two')}`],
    });
  });

  it('gives each answer the id and time of its own history row', async () => {
    const { service, history } = setup(() => json(VERIFY));
    const first = await service.verifyImage(new Blob(['jpeg']));
    const second = await service.verifyImage(new Blob(['jpeg']));
    expect(first.scannedAt).toBe('2026-09-13T10:00:00.000Z');
    expect(first.scanId).not.toBe(second.scanId);
    expect(history.read().map((row) => row.id)).toEqual([second.scanId, first.scanId]);
  });

  it('refuses typed codes: SecureCode labels are checked from photos', async () => {
    const { service, fetchImpl } = setup(() => json(VERIFY));
    await expect(service.verifyCode('SN-4')).rejects.toThrow(/photo/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(service.mode).toBe('photo');
  });
});
