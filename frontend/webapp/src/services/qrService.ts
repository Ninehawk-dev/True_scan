// The page behind the QR printed on a label. Kept apart from the camera verification: it answers with
// facts about the label (issued, withdrawn, how often it was checked), never with a genuine/fake verdict,
// because a QR code can be copied by anyone.
import type { LocationReading } from '../lib/types';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
export const QR_TIMEOUT_MS = 15_000;

const QR_STATES = ['registered', 'not_active', 'withdrawn', 'flagged', 'not_registered'] as const;
export type QrState = (typeof QR_STATES)[number];

export interface QrProduct {
  name: string;
  brand: string;
  volume?: string;
  batchNo: string;
  mfgDate: string;
  expiryDate: string;
  origin: string;
}

export interface QrResult {
  state: QrState;
  /** Lets the recall lookup run for this label. Absent when the label is not registered. */
  serial?: string;
  brandName?: string;
  product?: QrProduct;
  timesChecked?: number;
  firstCheck?: boolean;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

function readProduct(raw: unknown): QrProduct | undefined {
  if (!isObject(raw) || !text(raw.name)) return undefined;
  return {
    name: text(raw.name),
    brand: text(raw.brand),
    volume: text(raw.volume) || undefined,
    batchNo: text(raw.batch_no),
    mfgDate: text(raw.mfg_date),
    expiryDate: text(raw.expiry_date),
    origin: text(raw.origin),
  };
}

/** Ask what is known about a QR token, and record that someone looked, with where if the shopper shared it. */
export async function checkQr(token: string, location: LocationReading | undefined, fetchImpl: typeof fetch = fetch): Promise<QrResult> {
  if (!BASE) throw new Error('This page needs the TrueScan engine, which is not connected here.');
  const body: Record<string, unknown> = { location_status: location?.status ?? 'unavailable' };
  if (location?.position) {
    body.lat = location.position.lat;
    body.lng = location.position.lng;
    body.accuracy_m = location.position.accuracyM;
  }
  // Without a limit the page said "Checking this label…" for as long as the browser cared to wait,
  // and a failure showed the browser's own words ("Failed to fetch").
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), QR_TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetchImpl(`${BASE}/api/q/${encodeURIComponent(token)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new Error('No internet connection, or it is very weak. Try again.');
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 429) throw new Error('Too many checks from this connection. Wait a minute and try again.');
  if (!response.ok) throw new Error("We couldn't check this label right now. Try again in a moment.");
  const raw: unknown = await response.json();
  if (!isObject(raw)) throw new Error("We couldn't read the answer. Try again in a moment.");
  const state = QR_STATES.find((known) => known === raw.state) ?? 'not_registered';
  return {
    state,
    serial: text(raw.serial) || undefined,
    brandName: text(raw.brand_name) || undefined,
    product: readProduct(raw.product),
    timesChecked: typeof raw.times_checked === 'number' ? raw.times_checked : undefined,
    firstCheck: raw.first_check === true,
  };
}
