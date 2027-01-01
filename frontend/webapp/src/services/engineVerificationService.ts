import { noteCapture, takeCaptureNote } from '../lib/captureNote';
import { preparePhoto } from '../lib/preparePhoto';
import { clearQrLink, linkedQrToken } from '../lib/qrLink';
import { recordScan } from '../lib/recordScan';
import { reportPhoto } from '../lib/reportPhoto';
import { RetakeError, scanSessionId } from '../lib/retakes';
import { createStore } from '../lib/storage';
import type {
  Offer,
  Product,
  ResultReason,
  ResultState,
  RetakeReason,
  ScanRecord,
  ShapePoint,
  VerificationResult,
} from '../lib/types';
import type { HistoryStore, VerificationService } from './verificationService';

interface EngineServiceOptions {
  /** Engine origin, e.g. https://truescan-engineprod.onrender.com */
  baseUrl: string;
  /** Scan history stays on the device; the engine keeps no consumer accounts. */
  history?: HistoryStore;
  now?: () => Date;
  fetchImpl?: typeof fetch;
}

export const NETWORK_MESSAGE = 'No internet connection, or it is very weak. Try again.';
const TIMEOUT_MESSAGE = 'This is taking too long. Your connection may be slow. Try again.';
/**
 * The engine stops its slowest search after a few seconds and checks one photo at a time, so even
 * a check queued behind another answers well inside this.
 */
export const VERIFY_TIMEOUT_MS = 45_000;
export const REQUEST_TIMEOUT_MS = 60_000;
export const SERVICE_MESSAGE = 'Something went wrong on our side. Try again in a minute.';
const TOO_LARGE_MESSAGE = 'That photo is too large to send. Take a new one with the camera.';
const UNREADABLE_MESSAGE =
  "We couldn't find the SecureCode in that photo. Keep the whole code in the picture, and hold steady.";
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

// The server's retake reason (backend scan_decision.py) → one thing to change for the next photo.
const RETAKE_ADVICE: Record<RetakeReason, string> = {
  label_not_found: "We couldn't find the label. Keep the whole label in the picture.",
  photo_dark: "It's too dark. Move to brighter light, or turn on the torch.",
  photo_glare: 'There is glare on the label. Tilt the pack a little, or turn off the torch.',
  photo_far: 'The label is too small in the photo. Move a little closer.',
  photo_soft: 'The photo is out of focus. Hold the phone a little further away, wait until the label looks sharp, and keep it steady.',
  photo_video: 'The photo is not clear enough. Take a new one.',
  // These three say what to do with the photo, not what the check looked at on the label.
  grids_unclear: "The label isn't clear. In good light, wait until it looks sharp, and keep the phone steady.",
  colours_missing: 'Take one more photo in daylight, without the torch.',
  colours_unreadable: 'Take one more photo in daylight, a little further away, with no shadow on the label and no torch.',
  print_mismatch: 'Take one more photo, straight on and steady, in good light.',
  print_pale: 'Take one more photo in brighter light, near a window if you can, straight on and steady.',
};

const RETAKE_REASONS = Object.keys(RETAKE_ADVICE) as RetakeReason[];
const RESULT_REASONS: readonly ResultReason[] = [
  'label_not_found',
  'no_clear_photo',
  'colours_missing',
  'colours_unreadable',
  'print_mismatch',
  'print_pale',
  'codes_differ',
  'not_issued',
  'withdrawn',
  'not_active',
];

const toRetakeReason = (value: unknown): RetakeReason | undefined => RETAKE_REASONS.find((reason) => reason === value);
const toResultReason = (value: unknown): ResultReason | undefined => RESULT_REASONS.find((reason) => reason === value);

export function retakeMessage(reasons: string[], reason?: RetakeReason): string {
  if (reason) return RETAKE_ADVICE[reason];
  const hints = reasons.map((flag) => RETAKE_HINTS[flag]).filter((hint): hint is string => Boolean(hint));
  const lead = hints.length > 0 ? `The photo couldn't be checked: ${hints.join(', ')}.` : "The photo couldn't be checked clearly.";
  return `${lead} Try again in good light, with the whole SecureCode in the picture.`;
}

/** The retake request from the server → the error the scan screen shows, with which try this was. */
function toRetakeError(raw: JsonObject): RetakeError {
  const reason = toRetakeReason(raw.reason);
  const tryNo = count(raw.try);
  const maxTries = count(raw.max_tries);
  const advice = retakeMessage(strings(raw.retake_reasons), reason);
  return new RetakeError(advice, { reason, tryNo, maxTries });
}

/**
 * An /api/verify response → a VerificationResult. A retake request is thrown
 * as an error: the verdict from a poor capture isn't one to show a shopper.
 */
export function toVerificationResult(raw: unknown): VerificationResult {
  if (!isObject(raw)) throw new Error(SERVICE_MESSAGE);
  if (raw.retake_requested === true) throw toRetakeError(raw);

  const reason = toResultReason(raw.reason);
  const patternId = count(raw.pattern_id);
  const serial = text(raw.pattern_serial);
  if (patternId === undefined || !serial) {
    const state = toState(raw.state);
    // No label identified. A label the server couldn't read (a black-and-white copy, no clear photo)
    // comes with its reason and stays "couldn't confirm"; without a reason (an older server, or a
    // code that was never issued) it is "not in the registry", as before.
    if (state === 'not_registered' || reason === undefined) {
      return {
        code: `unregistered-${count(raw.id) ?? 0}`,
        verdict: 'not_found',
        state: 'not_registered',
        reason,
        firstScan: false,
        scanCount: 0,
        flags: [],
      };
    }
    return {
      code: `unread-${count(raw.id) ?? 0}`,
      verdict: 'suspicious',
      state: state === 'registered' ? 'not_confirmed' : state,
      reason,
      firstScan: false,
      scanCount: 0,
      flags: [],
    };
  }

  const scanCount = count(raw.scan_count) ?? 0;
  const base = {
    code: serial,
    firstScan: scanCount <= 1,
    scanCount,
    manyChecks: raw.many_checks === true,
    flagged: raw.flagged === true,
    product: toProduct(patternId, raw.product),
  };
  const state = toState(raw.state);
  if (state === 'registered') {
    return { ...base, verdict: 'registered', state, flags: [], offer: toOffer(raw.offer), shape: toShape(raw.shape) };
  }
  return { ...base, verdict: 'suspicious', state, reason, flags: [] };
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

  const service: VerificationService = {
    mode: 'photo',

    async verifyImage(photo, location) {
      const form = new FormData();
      form.append('captured', await preparePhoto(photo), 'securecode.jpg');
      form.append('location_status', location?.status ?? 'unavailable');
      // Links the photos of one scan, so the server ends it with one answer within a few tries.
      form.append('session_id', scanSessionId());
      // A scan started from a label's QR page: the server checks the photo shows that same label.
      const qrToken = linkedQrToken();
      if (qrToken) form.append('qr_token', qrToken);
      const note = takeCaptureNote();
      if (note) form.append('notes', note);
      if (location?.position) {
        form.append('lat', String(location.position.lat));
        form.append('lng', String(location.position.lng));
        form.append('accuracy_m', String(location.position.accuracyM));
      }
      // No answer: the note stays with this photo, which may be sent again.
      const response = await request('/api/verify', { method: 'POST', body: form }, VERIFY_TIMEOUT_MS).catch((error: unknown) => {
        noteCapture(note);
        throw error;
      });
      // The server looked at this photo and can't use it: a new photo is needed, not this one again.
      if (response.status === 422) throw new RetakeError(await unreadableMessage(response));
      if (response.status === 413) throw new RetakeError(TOO_LARGE_MESSAGE);
      if (!response.ok) {
        noteCapture(note);
        throw new Error(SERVICE_MESSAGE);
      }
      // A retake request throws here, keeping the QR link for the next photo of the same scan.
      const result = toVerificationResult(await response.json());
      clearQrLink();
      return recordScan(result, history, now());
    },

    async trackOffer(offerId, event) {
      try {
        await postJson(`/api/offers/${encodeURIComponent(offerId)}/events`, { type: event });
      } catch {
        // Counting is best effort; never interrupt the shopper for it.
      }
    },

    async verifyCode() {
      throw new Error("You can't type this code. Scan the SecureCode, or upload a photo of it.");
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
      // A photo that can't be read must not stop the report: it goes without that photo, and the page says so.
      const photos = (await Promise.all((input.photos ?? []).map(reportPhoto))).filter((photo): photo is string => photo !== null);
      const response = await postJson('/api/reports', {
        code: input.code,
        product: input.product,
        issue_type: input.issueType,
        store: input.store,
        notes: input.notes,
        photos: photos.length > 0 ? photos : undefined,
      });
      if (!response.ok) throw new Error((await errorDetail(response)) ?? SERVICE_MESSAGE);
      const body: unknown = await response.json();
      const ref = isObject(body) ? text(body.ref) : undefined;
      if (!ref) throw new Error(SERVICE_MESSAGE);
      const toBrand = isObject(body) && typeof body.to_brand === 'boolean' ? { toBrand: body.to_brand } : {};
      return { ref, photosKept: (isObject(body) ? count(body.photos) : undefined) ?? 0, ...toBrand };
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
