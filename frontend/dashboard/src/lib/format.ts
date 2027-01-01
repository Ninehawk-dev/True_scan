// Display helpers. The engine sends naive UTC datetimes ("2026-09-15T19:14:06.105645"),
// so a missing zone means UTC; dates ("2026-09-01") are calendar dates with no zone.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function parseUtc(iso: string): Date {
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso);
  return new Date(hasZone ? iso : `${iso}Z`);
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseUtc(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatShortDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = parseUtc(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** A calendar date (YYYY-MM-DD) or a datetime, shown as "5 Sep 2026". */
export function formatDate(value: string | null | undefined): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  const d = parseUtc(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatMonthYear(value: string | null | undefined): string {
  if (!value) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(value);
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '—';
}

export function formatNumber(n: number | null | undefined): string {
  return n === null || n === undefined ? '—' : n.toLocaleString('en-IN');
}

/** "1 label", "1,250 labels". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

export function formatPercent(part: number, whole: number): string {
  return whole ? `${Math.round((part / whole) * 100)}%` : '—';
}

export function formatConfidence(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : value.toFixed(3);
}

export function formatCoords(lat: number, lng: number, accuracy?: number | null): string {
  const acc = accuracy === null || accuracy === undefined ? '' : ` ±${Math.round(accuracy)} m`;
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}${acc}`;
}

export function todayIso(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const ROLE_LABELS: Record<string, string> = {
  godmode: 'Godmode',
  brand_admin: 'Brand admin',
  brand_member: 'Brand member',
  vendor_admin: 'Vendor admin',
  vendor_operator: 'Vendor operator',
};

export const PERMISSION_LABELS: Record<string, string> = {
  labels: 'Create labels and bulk print files',
  scans: 'See scans, GPS locations and alerts',
  warranties: 'See warranties (personal data)',
  offers: 'Manage offers and ads',
};

export const PERMISSION_SHORT: Record<string, string> = {
  labels: 'Labels',
  scans: 'Scans',
  warranties: 'Warranties',
  offers: 'Offers',
};

export function verdictLabel(verdict: string | null | undefined): string {
  if (verdict === 'AUTHENTIC') return 'Matched';
  if (verdict === 'SUSPICIOUS') return 'Not confirmed';
  if (verdict === 'COUNTERFEIT') return 'Not registered';
  return 'Could not verify';
}

/** The label itself read like a copy: the shopper was told "Copy suspected" (LABEL_REASONS on the server). */
const COPY_REASONS = ['colours_missing', 'colours_unreadable', 'print_mismatch', 'print_pale'];

/** The result of a scan in the words the shopper read. */
export function resultLabel(scan: { verdict?: string | null; reason?: string | null }): string {
  if (scan.verdict !== 'AUTHENTIC' && scan.reason && COPY_REASONS.includes(scan.reason)) return 'Copy suspected';
  return verdictLabel(scan.verdict);
}

// What happened, never how a copy is found: these words also leave the house in the CSV.
const REASONS: Record<string, string> = {
  ...Object.fromEntries(COPY_REASONS.map((r) => [r, 'The print looks like a copy'])),
  label_not_found: 'No label found in the photo',
  no_clear_photo: 'No clear photo after 3 tries',
  photo_video: 'Video picture: asked for a photo from the phone camera',
  photo_dark: 'Photo too dark',
  photo_glare: 'Glare on the photo',
  photo_far: 'Phone too far away',
  photo_soft: 'Photo not sharp',
  grids_unclear: 'Label not clear in the photo',
  codes_differ: 'QR and SecureCode from two different labels',
  not_issued: 'This code was never issued',
  withdrawn: 'The code is withdrawn',
  not_active: 'The code is not active yet',
};

/** The server's reason code for a scan that wasn't confirmed, in words; null when there is none. */
export function reasonLabel(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return REASONS[reason] ?? reason.replace(/_/g, ' ');
}

/** Serials a print job will use, e.g. ("PT-", 1, 4, 12) → PT-0001 … PT-0012. */
export function serialRange(prefix: string, start: number, digits: number, quantity: number): [string, string] {
  const make = (n: number) => `${prefix}${String(n).padStart(digits, '0')}`;
  return [make(start), make(start + Math.max(quantity, 1) - 1)];
}

export function toCsv(rows: Record<string, unknown>[], columns: { key: string; label: string }[]): string {
  const cell = (value: unknown) => {
    const text = value === null || value === undefined ? '' : String(value);
    // Quote everything with separators, quotes or newlines; neutralise spreadsheet formulas.
    const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
    return /[",\n\r]/.test(safe) || safe !== text ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const lines = [columns.map((c) => cell(c.label)).join(',')];
  for (const row of rows) lines.push(columns.map((c) => cell(row[c.key])).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** A random temporary password for new accounts: shown once, shared by the admin out of band. */
export function temporaryPassword(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = new Uint32Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/** What the shopper picked as the problem: "Looks copied". */
export function issueLabel(issue: string | null): string {
  if (!issue) return '—';
  const text = issue.replace(/[_-]+/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
