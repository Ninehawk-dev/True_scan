// Talks to the TrueScan engine with a Bearer session token. No cookies: the dashboard is
// on its own origin, and the token only lives in this tab (or this device, if the user
// chose to stay signed in).

export const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export class ApiError extends Error {
  readonly status: number;
  /** Machine-readable reason from the engine (e.g. "step_up_required"), when it sent one. */
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

export type Query = Record<string, string | number | boolean | null | undefined>;

let token: string | null = null;
let onUnauthorized: (() => void) | null = null;

export function setToken(value: string | null): void {
  token = value;
}

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

// Some actions (creating a job, engaging a vendor, closing a job…) ask for a fresh authenticator
// code. The screen that owns the prompt registers itself here: it resolves true once the code was
// accepted, false if the person cancelled. The request is then sent once more.
let onStepUp: (() => Promise<boolean>) | null = null;

export function setStepUpHandler(handler: (() => Promise<boolean>) | null): void {
  onStepUp = handler;
}

export function buildUrl(path: string, query?: Query): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key, String(value));
  }
  const qs = params.toString();
  if (!qs) return `${API_BASE}${path}`;
  // The path may already carry a query; joining with another '?' would break it.
  return `${API_BASE}${path}${path.includes('?') ? '&' : '?'}${qs}`;
}

const FIELD_NAMES: Record<string, string> = {
  batch_no: 'Batch number',
  mfg_date: 'Manufacturing date',
  expiry_date: 'Expiry date',
  fssai_license: 'FSSAI licence',
  cta_url: 'Button link',
  starts_on: 'Start date',
  ends_on: 'End date',
  serial_prefix: 'Serial prefix',
  serial_start: 'First serial number',
  serial_digits: 'Serial digits',
  per_file: 'Labels per file',
  contact_url: 'Contact link',
  notice_url: 'Notice link',
  store_url: 'Store link',
  video_url: 'Video link',
  recalled_on: 'Recall date',
  due_on: 'Due date',
  admin_username: 'Admin username',
  admin_password: 'Temporary password',
  new_password: 'New password',
};

function fieldLabel(loc: unknown[]): string {
  const parts = loc.filter((p) => p !== 'body' && typeof p === 'string') as string[];
  const last = parts[parts.length - 1];
  if (!last) return '';
  const name = FIELD_NAMES[last] ?? last.replace(/_/g, ' ');
  return name.charAt(0).toUpperCase() + name.slice(1);
}

const last = (loc: unknown[] | undefined) => (Array.isArray(loc) ? String(loc[loc.length - 1] ?? '') : '');

/** The engine's own rule text, said the way a person would. */
function plainProblem(label: string, field: string, msg: string): string {
  const name = label || 'This';
  if (/field required/i.test(msg)) return `${name} is missing.`;
  if (/valid date/i.test(msg)) return `${name}: choose a date.`;
  if (/should match pattern/i.test(msg)) {
    if (field === 'contact_url') return 'How to reach you must be a phone number, a mail address or a web address.';
    if (/url|link/i.test(field)) return `${name} must start with https://`;
    if (/username/i.test(field)) return `${name} can't contain spaces.`;
    return `${name} has characters that can't be used here.`;
  }
  if (/valid (integer|number)/i.test(msg)) return `${name} must be a number.`;
  const short = /at least (\d+) characters?/i.exec(msg);
  if (short) return short[1] === '1' ? `${name} is missing.` : `${name} needs at least ${short[1]} characters.`;
  const long = /at most (\d+) characters?/i.exec(msg);
  if (long) return `${name} can have at most ${long[1]} characters.`;
  const text = msg.replace(/^Value error, /, '');
  return label ? `${label}: ${text}` : text;
}

/** Turn a FastAPI error body into one readable sentence. */
export function detailMessage(detail: unknown, fallback: string): string {
  if (typeof detail === 'string' && detail.trim()) return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((item) => {
        if (!item || typeof item !== 'object') return String(item);
        const { loc, msg } = item as { loc?: unknown[]; msg?: string };
        const label = Array.isArray(loc) ? fieldLabel(loc) : '';
        return plainProblem(label, last(loc), msg ?? 'is not valid');
      })
      .join(' · ');
  }
  return fallback;
}

interface RequestOptions {
  query?: Query;
  body?: unknown;
  form?: FormData;
  signal?: AbortSignal;
}

async function send(method: string, path: string, options: RequestOptions = {}, retried = false): Promise<Response> {
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let body: BodyInit | undefined;
  if (options.form) {
    body = options.form;
  } else if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.body);
  }
  let response: Response;
  try {
    response = await fetch(buildUrl(path, options.query), { method, headers, body, signal: options.signal });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, "Couldn't reach the TrueScan engine. Check your connection and try again.");
  }
  if (response.ok) return response;

  let detail: unknown;
  let code: string | null = null;
  try {
    const body = (await response.json()) as { detail?: unknown; code?: unknown };
    detail = body.detail;
    code = typeof body.code === 'string' ? body.code : null;
  } catch {
    detail = undefined;
  }
  if (response.status === 403 && code === 'step_up_required' && onStepUp && !retried) {
    if (await onStepUp()) return send(method, path, options, true);
  }
  // A wrong authenticator code is a 401 as well, but the session is fine: don't sign out for it.
  if (response.status === 401 && code !== 'invalid_code' && token && onUnauthorized) onUnauthorized();
  const fallback =
    response.status === 401
      ? 'Your session has ended. Sign in again.'
      : response.status >= 500
        ? 'The engine hit a problem. Try again in a moment.'
        : `Request failed (${response.status}).`;
  throw new ApiError(response.status, detailMessage(detail, fallback), code);
}

export async function request<T>(method: string, path: string, options?: RequestOptions): Promise<T> {
  const response = await send(method, path, options);
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export async function fetchBytes(path: string, query?: Query): Promise<ArrayBuffer> {
  const response = await send('GET', path, { query });
  return response.arrayBuffer();
}

/** A file the engine builds from what is sent, such as a proof of a placement that isn't saved. */
export async function postForBytes(path: string, body: unknown, query?: Query): Promise<ArrayBuffer> {
  const response = await send('POST', path, { body, query });
  return response.arrayBuffer();
}

export function filenameFrom(disposition: string | null, fallback: string): string {
  if (!disposition) return fallback;
  const star = /filename\*=(?:UTF-8'')?([^;]+)/i.exec(disposition);
  if (star?.[1]) return decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
  const plain = /filename="?([^";]+)"?/i.exec(disposition);
  return plain?.[1]?.trim() || fallback;
}

export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Download a file that needs the session token (print files, label PDFs). */
export async function download(path: string, query: Query | undefined, fallbackName: string): Promise<string> {
  const response = await send('GET', path, { query });
  const name = filenameFrom(response.headers.get('Content-Disposition'), fallbackName);
  saveBlob(await response.blob(), name);
  return name;
}

/** Print files in one zip. A zip is sent only once all of it is built, so a few at a time keeps each wait short. */
const FILES_PER_ZIP = 10;

/**
 * Download every print file of a job as zip files. The server sends a job in parts and says
 * where the next one starts (X-Next-Start); this keeps asking until it is empty.
 * `onPart` hears which zip is being built, of how many. Returns how many zip files were saved.
 */
export async function downloadZips(
  path: string,
  query: Query | undefined,
  fallbackName: string,
  files = 0,
  onPart?: (part: number, parts: number) => void,
): Promise<number> {
  let start = 0;
  let saved = 0;
  for (let guard = 0; guard < 100; guard += 1) {
    onPart?.(saved + 1, Math.max(Math.ceil(files / FILES_PER_ZIP), saved + 1));
    const response = await send('GET', path, { query: { ...(query ?? {}), start, count: FILES_PER_ZIP } });
    saveBlob(await response.blob(), filenameFrom(response.headers.get('Content-Disposition'), fallbackName));
    saved += 1;
    const next = Number(response.headers.get('X-Next-Start'));
    if (!response.headers.get('X-Next-Start') || !Number.isFinite(next) || next <= start) break;
    start = next;
  }
  return saved;
}

export function errorText(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Try again.';
}
