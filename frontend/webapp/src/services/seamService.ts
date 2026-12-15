/**
 * The seal bench's own service, deliberately standing on its own.
 *
 * It talks to two places and no others:
 *
 *   - `/api/seam/*` for its own readings and its own fitted threshold. Nothing else in the
 *     app reads or writes those.
 *   - `/api/calibration/verify` for the pattern half, which is read-only on the engine: it
 *     applies whatever calibration is currently live, records no verification and moves no
 *     scan count. That is how the seal scanner inherits an improvement to the calibration
 *     without being calibrated separately, and why it can never change it.
 *
 * It imports nothing from `calibrationService` or either verification service — not even the
 * passcode helper — so no call it makes can reach calibration data, and a test enforces that.
 * The small cost is parsing the verify response here; the response shape is the handful of
 * fields below, not the shopper's full result, because the bench shows less than a shopper.
 */
import { preparePhoto } from '../lib/preparePhoto';
import type { SealModel } from '../features/seam/verdict';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
/** The same passcode the calibration bench stores, read directly rather than imported. */
const PASSCODE_KEY = 'truescan.calibrationPasscode';
const TIMEOUT_MS = 45_000;

export class SeamError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'SeamError';
    this.status = status;
  }
}

function passcode(): string {
  try {
    return localStorage.getItem(PASSCODE_KEY) ?? '';
  } catch {
    return '';
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { ...(init.headers ?? {}), 'x-calibration-passcode': passcode() },
    });
  } catch {
    throw new SeamError("Couldn't reach the engine. Try again in a moment.", 0);
  } finally {
    clearTimeout(timer);
  }
  if (response.status === 401) {
    throw new SeamError('The calibration passcode was not accepted. Open Calibration and enter it again.', 401);
  }
  if (!response.ok) {
    let detail = `That didn't work (${response.status}).`;
    try {
      const body = await response.json();
      if (typeof body?.detail === 'string') detail = body.detail;
      else if (typeof body?.detail?.error === 'string') detail = body.detail.error;
    } catch {
      // Keep the status-code message.
    }
    throw new SeamError(detail, response.status);
  }
  return response.json() as Promise<T>;
}

export interface StoredReading {
  id: number;
  truth: 'sealed' | 'opened';
  slip_mm: number;
  spread_mm: number;
  bars: number;
  frames: number;
  serial: string | null;
  note: string | null;
  created_at: string;
}

export interface SeamSummary {
  model: SealModel;
  total: number;
  readings: StoredReading[];
}

export function fetchSeamSummary(): Promise<SeamSummary> {
  return call<SeamSummary>('/api/seam/summary');
}

export interface NewReading {
  truth: 'sealed' | 'opened';
  slip_mm: number;
  spread_mm: number;
  bars: number;
  frames: number;
  serial?: string | null;
  note?: string | null;
}

export function addReading(reading: NewReading): Promise<{ reading: StoredReading; model: SealModel }> {
  return call('/api/seam/readings', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(reading),
  });
}

export function removeReading(id: number): Promise<{ ok: boolean; model: SealModel }> {
  return call(`/api/seam/readings/${id}`, { method: 'DELETE' });
}

export function resetSeam(): Promise<{ ok: boolean; model: SealModel }> {
  return call('/api/seam/reset', { method: 'POST' });
}

export interface LabelBand {
  width_mm: number;
  height_mm: number;
  x: number;
  y: number;
  width: number;
  height: number;
  aspect: number;
  orientation: 'horizontal' | 'vertical';
}

/**
 * Where this label's seal band is, so the camera can outline the real thing rather than a
 * generic strip. Null when the label's artwork carries no band — which is not an error.
 */
export async function fetchLabelBand(serial: string): Promise<{ band: LabelBand | null; reason?: string }> {
  return call(`/api/seam/label/${encodeURIComponent(serial)}`);
}

/** What the bench needs from a pattern check — less than a shopper's screen shows. */
export interface PatternOutcome {
  verdict: string | null;
  confidence: number | null;
  serial: string | null;
  product: string | null;
  decidedBy: string;
}

/**
 * The pattern half, through the engine's read-only endpoint.
 *
 * Nothing is recorded: no verification row, no scan count, no calibration sample. The
 * verdict comes from whatever calibration is live at the moment of the scan.
 */
export async function verifyPattern(photo: Blob): Promise<PatternOutcome> {
  const form = new FormData();
  form.append('captured', await preparePhoto(photo), 'securecode.jpg');
  form.append('location_status', 'unavailable');
  const body = await call<{
    verdict?: string | null;
    confidence?: number | null;
    pattern_serial?: string | null;
    product?: { name?: string | null } | null;
    decided_by?: string | null;
  }>('/api/calibration/verify', { method: 'POST', body: form });
  return {
    verdict: body.verdict ?? null,
    confidence: typeof body.confidence === 'number' ? body.confidence : null,
    serial: body.pattern_serial ?? null,
    product: body.product?.name ?? null,
    decidedBy: body.decided_by ?? 'engine thresholds',
  };
}
