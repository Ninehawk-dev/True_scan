// Calibration is a testing tool, kept apart from the shopper's verification service on purpose:
// it has its own endpoints, its own data and its own results. Nothing here touches a normal scan.
import { preparePhoto } from '../lib/preparePhoto';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
const PASSCODE_KEY = 'truescan.calibrationPasscode';

export type Truth = 'original' | 'counterfeit';

export interface CalibrationModel {
  kind: 'none' | 'threshold' | 'weights';
  ready: boolean;
  samples: number;
  originals: number;
  counterfeits: number;
  needs: number;
  engine_accuracy: number | null;
  calibrated_accuracy: number | null;
  threshold?: number;
  /** How each candidate rule scored, held out by physical label. */
  options?: Record<string, number>;
  items?: number;
  measured?: number;
  unmeasured?: number;
  reason?: string;
}

export interface CalibrationScan {
  id: number;
  truth: Truth;
  engine_verdict: string | null;
  calibrated_verdict: string | null;
  confidence: number | null;
  serial: string | null;
  created_at: string;
  note?: string | null;
}

export interface CalibrationSummary {
  model: CalibrationModel;
  total: number;
  scans: CalibrationScan[];
}

export interface ScanOutcome {
  scan: CalibrationScan;
  engine: { verdict: string | null; confidence: number | null; correct: boolean };
  calibrated: { verdict: string | null; score: number | null; using: string; correct: boolean | null };
  model: CalibrationModel;
}

export function storedPasscode(): string | null {
  try {
    return localStorage.getItem(PASSCODE_KEY);
  } catch {
    return null;
  }
}

export function setStoredPasscode(code: string | null): void {
  try {
    if (code) localStorage.setItem(PASSCODE_KEY, code);
    else localStorage.removeItem(PASSCODE_KEY);
  } catch {
    // Private browsing: the code simply won't be remembered.
  }
}

export class CalibrationError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'CalibrationError';
    this.status = status;
  }
}

async function call<T>(path: string, init: RequestInit = {}, passcode = storedPasscode()): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${BASE}${path}`, {
      ...init,
      headers: { ...(init.headers ?? {}), 'x-calibration-passcode': passcode ?? '' },
    });
  } catch {
    throw new CalibrationError(0, "Couldn't reach TrueScan. Check your connection and try again.");
  }
  if (!response.ok) {
    let detail: unknown;
    try {
      detail = ((await response.json()) as { detail?: unknown }).detail;
    } catch {
      detail = undefined;
    }
    const message =
      typeof detail === 'string'
        ? detail
        : response.status === 401
          ? 'Wrong calibration passcode.'
          : 'That scan could not be added. Try again.';
    throw new CalibrationError(response.status, message);
  }
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function fetchSummary(passcode?: string): Promise<CalibrationSummary> {
  return call<CalibrationSummary>('/api/calibration/summary', {}, passcode ?? storedPasscode());
}

export async function submitScan(photo: Blob, truth: Truth, note = ''): Promise<ScanOutcome> {
  const form = new FormData();
  // Prepared exactly like a shopper's scan, so the scores mean the same thing.
  form.append('captured', await preparePhoto(photo), 'securecode.jpg');
  form.append('truth', truth);
  if (note.trim()) form.append('note', note.trim());
  return call<ScanOutcome>('/api/calibration/scans', { method: 'POST', body: form });
}

export interface CheckOutcome {
  engine: { verdict: string | null; confidence: number | null };
  calibrated: { verdict: string | null; score: number | null; using: string };
  serial: string | null;
  model: CalibrationModel;
}

/** The test scanner: judged by the calibrated rule, never added to the calibration data. */
export async function checkScan(photo: Blob): Promise<CheckOutcome> {
  const form = new FormData();
  form.append('captured', await preparePhoto(photo), 'securecode.jpg');
  return call<CheckOutcome>('/api/calibration/check', { method: 'POST', body: form });
}

export function measureStored(limit = 5): Promise<{ measured: number; failed: number; remaining: number; model: CalibrationModel }> {
  return call(`/api/calibration/measure?limit=${limit}`, { method: 'POST' });
}

export function calibrateNow(): Promise<{ model: CalibrationModel }> {
  return call('/api/calibration/fit', { method: 'POST' });
}

// ── Publishing to the live scanner ────────────────────────────────────────
// Separate endpoints on purpose: calibrating changes nothing a shopper sees, and only a
// deliberate publish does. Each of these sends confirm:true, which the engine insists on.

export interface PublishedModel {
  version: number;
  kind: string;
  ready: boolean;
  accuracy?: number | null;
  published_at: string;
  published_by: string;
  note?: string;
}

export interface Flips {
  scans: number;
  changed: number;
  to_genuine: number;
  to_counterfeit: number;
  undecided: number;
}

export interface PublishStatus {
  live: PublishedModel | null;
  candidate: (PublishedModel & { updated_at?: string }) | null;
  candidate_is_live: boolean;
  /** What the calibration model would have said about scans already taken. */
  flips: Flips;
  history: PublishedModel[];
}

export interface Decision {
  id: number;
  at: string;
  verdict: string | null;
  engine_verdict: string | null;
  confidence: number | null;
  engine_confidence: number | null;
  decided_by: string;
}

/** What the published model actually decided on live scans, against what the engine would have. */
export interface Decisions {
  version: number | null;
  judged: number;
  differed: number;
  to_genuine: number;
  to_counterfeit: number;
  recent: Decision[];
}

export function fetchPublishStatus(): Promise<PublishStatus> {
  return call<PublishStatus>('/api/publish/status');
}

export function fetchDecisions(): Promise<Decisions> {
  return call<Decisions>('/api/publish/decisions');
}

export function publishModel(note = ''): Promise<{ ok: true; live: PublishedModel }> {
  return call('/api/publish/model', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true, note }),
  });
}

export function withdrawModel(): Promise<{ ok: true; live: null }> {
  return call('/api/publish/withdraw', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true }),
  });
}

export function restoreModel(version: number): Promise<{ ok: true; live: PublishedModel }> {
  return call('/api/publish/restore', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: true, version }),
  });
}

export function removeScan(id: number): Promise<{ ok: boolean; model: CalibrationModel }> {
  return call(`/api/calibration/scans/${id}`, { method: 'DELETE' });
}

export function resetCalibration(): Promise<{ ok: boolean; model: CalibrationModel }> {
  return call('/api/calibration/reset', { method: 'POST' });
}
