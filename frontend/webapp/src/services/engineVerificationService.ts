import { takeCaptureNote } from '../lib/captureNote';
import { preparePhoto } from '../lib/preparePhoto';
import { RetakeError } from '../lib/retakes';
import { createStore } from '../lib/storage';
import type { Offer, Product, ResultState, ScanRecord, ShapePoint, VerificationResult } from '../lib/types';
import type { HistoryStore, VerificationService } from './verificationService';

interface EngineServiceOptions {
  /** Engine origin, e.g. https://truescan-engineprod.onrender.com */
  baseUrl: string;
  /** Scan history stays on the device; the engine keeps no consumer accounts. */
  history?: HistoryStore;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

const NETWORK_MESSAGE = "Couldn't reach the verification service. Check your connection and try again.";
const TIMEOUT_MESSAGE = 'The check is taking too long. Please try again.';
/**
 * The engine stops its slowest search after a few seconds and checks one photo at a time, so even
 * a check queued behind another answers well inside this.
 */
export const VERIFY_TIMEOUT_MS = 45_000;
export const REQUEST_TIMEOUT_MS = 60_000;
const SERVICE_MESSAGE = 'The verification service had a problem. Please try again in a moment.';
const UNREADABLE_MESSAGE =
  "We couldn't find the SecureCode in that photo. Fit the whole code inside the frame, hold steady and try again.";
const UNOPENABLE_MESSAGE =
  "That photo couldn't be opened. Take a new photo of the SecureCode, or upload it as a JPEG or PNG.";

// Engine capture-quality flags (cdp_engine.verify_pattern retake_reasons).
const RETAKE_HINTS: Record<string, string> = {
  is_very_dark: "it's too dark",
  is_low_light: 'the light is low',
  is_blurry: 'the photo is blurry',
  is_overexposed: "there's glare on the label",
  is_too_far: 'the code is too far away',
};

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;
const count = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item: unknown): item is string => typeof item === 'string') : [];

/** Product details stored on a pattern at generation (snake_case) → the app's Product. */
export function toProduct(patternId: number, raw: unknown): Product | undefined {
  if (!isObject(raw)) return undefined;
  const name = text(raw.name);
  const brand = text(raw.brand);
  const batchNo = text(raw.batch_no);
  const mfgDate = text(raw.mfg_date);
  const expiryDate = text(raw.expiry_date);
  if (!name || !brand || !batchNo || !mfgDate || !expiryDate) return undefined;
  return {
    id: String(patternId),
    name,
    brand,
    images: [],
    volume: text(raw.volume),
    batchNo,
    mfgDate,
    expiryDate,
    mrp: text(raw.mrp),
    origin: text(raw.origin) ?? '',
    description: text(raw.description) ?? '',
    sellers: [],
    fssaiLicense: text(raw.fssai_license),
  };
}

/** A brand offer from the engine → the app's Offer. Only https links are kept. */
export function toOffer(raw: unknown): Offer | undefined {
  if (!isObject(raw)) return undefined;
  const headline = text(raw.headline);
  const id = typeof raw.id === 'number' || typeof raw.id === 'string' ? String(raw.id) : undefined;
  if (!id || !headline) return undefined;
  const link = text(raw.cta_url);
  return {
    id,
    brandName: text(raw.brand_name) ?? '',
    headline,
    message: text(raw.message),
    couponCode: text(raw.coupon_code),
    ctaUrl: link && /^https:\/\//i.test(link) ? link : undefined,
  };
}

export function retakeMessage(reasons: string[]): string {
  const hints = reasons.map((reason) => RETAKE_HINTS[reason]).filter((hint): hint is string => Boolean(hint));
  const lead = hints.length > 0 ? `The photo couldn't be checked: ${hints.join(', ')}.` : "The photo couldn't be checked clearly.";
  return `${lead} Try again in good light with the SecureCode filling the frame.`;
}

/**
 * An /api/verify response → a VerificationResult. A retake request is thrown
 * as an error: the verdict from a poor capture isn't one to show a shopper.
 */
export function toVerificationResult(raw: unknown): VerificationResult {
  if (!isObject(raw)) throw new Error(SERVICE_MESSAGE);
  if (raw.retake_requested === true) throw new RetakeError(retakeMessage(strings(raw.retake_reasons)));

  const patternId = count(raw.pattern_id);
  const serial = text(raw.pattern_serial);
  if (patternId === undefined || !serial) {
    return {
      code: `unregistered-${count(raw.id) ?? 0}`,
      verdict: 'not_found',
      state: 'not_registered',
      firstScan: false,
      scanCount: 0,
      flags: ["This SecureCode isn't in the brand's registry"],
    };
  }

  const scanCount = count(raw.scan_count) ?? 0;
  const base = {
    code: serial,
    firstScan: scanCount <= 1,
    scanCount,
    manyChecks: raw.many_checks === true,
    product: toProduct(patternId, raw.product),
  };
  const state = toState(raw.state);
  if (state === 'registered') {
    return { ...base, verdict: 'registered', state, flags: [], offer: toOffer(raw.offer), shape: toShape(raw.shape) };
  }
  return { ...base, verdict: 'suspicious', state, flags: [] };
}

const SHAPE_LIMITS = [16, 6, 16, 4] as const;
const MAX_SHAPE_POINTS = 1536;

/** The grids' crossing points from the server, kept only if every one is a small whole-number quadruple. */
export function toShape(raw: unknown): ShapePoint[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SHAPE_POINTS) return undefined;
  const points: ShapePoint[] = [];
  for (const item of raw) {
    if (!Array.isArray(item) || item.length !== 4) return undefined;
    const values: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const v: unknown = item[i];
      const limit = SHAPE_LIMITS[i] ?? 0;
      if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v >= limit) return undefined;
      values.push(v);
    }
    const [x = 0, y = 0, z = 0, d = 0] = values;
    points.push([x, y, z, d]);
  }
  return points;
}

const STATES: readonly ResultState[] = ['registered', 'not_confirmed', 'not_active', 'withdrawn', 'not_registered'];

/** The server's state, or the cautious one when it sends something this app doesn't know. */
function toState(value: unknown): ResultState {
  return STATES.find((state) => state === value) ?? 'not_confirmed';
}

/** The engine returns 422 both when it can't open the file and when it can't find the codes in it. */
async function unreadableMessage(response: Response): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  const error = isObject(body) && isObject(body.detail) ? text(body.detail.error) : undefined;
  return error?.startsWith('Cannot load image') ? UNOPENABLE_MESSAGE : UNREADABLE_MESSAGE;
}

async function errorDetail(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (!isObject(body)) return undefined;
    if (typeof body.detail === 'string') return body.detail;
    const first: unknown = Array.isArray(body.detail) ? body.detail[0] : undefined;
    if (isObject(first) && typeof first.msg === 'string') return first.msg.replace(/^Value error, /, '');
  } catch {
    // Not JSON.
  }
  return undefined;
}

/** Verification against the TrueScan engine: photos of the printed SecureCode go to /api/verify. */
export function createEngineVerificationService({
  baseUrl,
  history = createStore<ScanRecord[]>('truescan.history', []),
  now = () => new Date(),
  fetchImpl = (input, init) => fetch(input, init),
}: EngineServiceOptions): VerificationService {
  const root = baseUrl.replace(/\/+$/, '');
  let nextScanId = 1;

  async function request(path: string, init?: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetchImpl(`${root}${path}`, { ...init, signal: controller.signal });
    } catch {
      throw new Error(controller.signal.aborted ? TIMEOUT_MESSAGE : NETWORK_MESSAGE);
    } finally {
      clearTimeout(timer);
    }
  }

  const postJson = (path: string, body: unknown) =>
    request(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  function record(result: VerificationResult): void {
    const scannedAt = now();
    const entry: ScanRecord = {
      id: `scan-${scannedAt.getTime()}-${nextScanId++}`,
      code: result.code,
      productName: result.product?.name ?? (result.verdict === 'not_found' ? 'Unknown product' : 'SecureCode product'),
      scannedAt: scannedAt.toISOString(),
      verdict: result.verdict,
    };
    history.write([entry, ...history.read()]);
  }

  const service: VerificationService = {
    mode: 'photo',

    async verifyImage(photo, location) {
      const form = new FormData();
      form.append('captured', await preparePhoto(photo), 'securecode.jpg');
      form.append('location_status', location?.status ?? 'unavailable');
      const note = takeCaptureNote();
      if (note) form.append('notes', note);
      if (location?.position) {
        form.append('lat', String(location.position.lat));
        form.append('lng', String(location.position.lng));
        form.append('accuracy_m', String(location.position.accuracyM));
      }
      const response = await request('/api/verify', { method: 'POST', body: form }, VERIFY_TIMEOUT_MS);
      if (response.status === 422) throw new Error(await unreadableMessage(response));
      if (!response.ok) throw new Error(SERVICE_MESSAGE);
      const result = toVerificationResult(await response.json());
      record(result);
      return result;
    },

    async trackOffer(offerId, event) {
      try {
        await postJson(`/api/offers/${encodeURIComponent(offerId)}/events`, { type: event });
      } catch {
        // Counting is best effort; never interrupt the shopper for it.
      }
    },

    async verifyCode() {
      throw new Error('SecureCode labels are checked from a photo. Scan the label or upload a photo of it.');
    },

    async getProduct(id) {
      const response = await request(`/api/products/${encodeURIComponent(id)}`);
      if (response.status === 404) throw new Error('Product not found');
      if (!response.ok) throw new Error(SERVICE_MESSAGE);
      const body: unknown = await response.json();
      const product = isObject(body) ? toProduct(count(body.pattern_id) ?? Number(id), body.product) : undefined;
      if (!product) throw new Error('Product not found');
      return product;
    },

    async getJourney(id) {
      // The engine records manufacture only; later hand-offs aren't tracked yet.
      const product = await service.getProduct(id);
      return [{ date: product.mfgDate, title: 'Manufactured', location: product.origin, done: true }];
    },

    async getHistory() {
      return [...history.read()];
    },

    async submitReport(input) {
      const response = await postJson('/api/reports', {
        code: input.code,
        issue_type: input.issueType,
        store: input.store,
        notes: input.notes,
      });
      if (!response.ok) throw new Error((await errorDetail(response)) ?? SERVICE_MESSAGE);
      const body: unknown = await response.json();
      const ref = isObject(body) ? text(body.ref) : undefined;
      if (!ref) throw new Error(SERVICE_MESSAGE);
      return { ref };
    },

    async registerWarranty(input) {
      const patternId = Number(input.productId);
      if (!Number.isInteger(patternId)) throw new Error('Product not found');
      const response = await postJson('/api/warranties', {
        pattern_id: patternId,
        name: input.name,
        email: input.email,
        purchase_date: input.purchaseDate,
      });
      if (response.status === 404) throw new Error('Product not found');
      if (!response.ok) throw new Error((await errorDetail(response)) ?? SERVICE_MESSAGE);
      return { ok: true };
    },
  };

  return service;
}
