// Recalls are asked for separately, after a verification has already succeeded. Kept apart from
// the verification service on purpose: a recall lookup can never delay or break a scan.
const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

export interface Recall {
  id: number;
  severity: 'safety' | 'quality' | 'withdrawal';
  headline: string;
  verifiedLine: string;
  reason: string;
  action: string;
  scopeLabel: string;
  serial: string;
  recalledOn: string;
  brandName: string;
  contactLabel: string;
  contactUrl?: string;
  noticeUrl?: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/** The active recall covering this label, or null. Throws only so the caller can offer a retry. */
export async function lookupRecall(code: string, fetchImpl: typeof fetch = fetch): Promise<Recall | null> {
  if (!BASE || !code) return null;
  const response = await fetchImpl(`${BASE}/api/recalls/for-label?serial=${encodeURIComponent(code)}`);
  if (!response.ok) throw new Error('recall lookup failed');
  const body: unknown = await response.json();
  const raw = isObject(body) ? body.recall : null;
  if (!isObject(raw)) return null;
  const severity = text(raw.severity);
  return {
    id: typeof raw.id === 'number' ? raw.id : 0,
    severity: severity === 'quality' || severity === 'withdrawal' ? severity : 'safety',
    headline: text(raw.headline),
    verifiedLine: text(raw.verified_line),
    reason: text(raw.reason),
    action: text(raw.action),
    scopeLabel: text(raw.scope_label),
    serial: text(raw.serial),
    recalledOn: text(raw.recalled_on),
    brandName: text(raw.brand_name),
    contactLabel: text(raw.contact_label),
    contactUrl: text(raw.contact_url) || undefined,
    noticeUrl: text(raw.notice_url) || undefined,
  };
}
