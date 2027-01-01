// Month names are fixed rather than taken from Intl: newer locale data
// abbreviates September as "Sept" in en-GB, and packs and the wireframe use "Sep".
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

const month = (index: number): string => MONTHS[index] ?? '';
const pad = (value: number): string => String(value).padStart(2, '0');

function parseDateOnly(iso: string): Date | null {
  if (!DATE_ONLY.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  if (y === undefined || m === undefined || d === undefined) return null;
  return new Date(Date.UTC(y, m - 1, d));
}

function localTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** "2024-09-17" → "17 Sep 2024". Unparseable input is returned as-is. */
export function formatDate(iso: string): string {
  const date = parseDateOnly(iso);
  return date ? `${date.getUTCDate()} ${month(date.getUTCMonth())} ${date.getUTCFullYear()}` : iso;
}

/** "2026-09-30" → "Sep 2026": expiry is shown to the month, as on packs. */
export function formatMonthYear(iso: string): string {
  const date = parseDateOnly(iso);
  return date ? `${month(date.getUTCMonth())} ${date.getUTCFullYear()}` : iso;
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Scan time relative to `now`: "Today · 09:41", "Yesterday · 18:20", "9 Sep · 14:05". */
export function formatScanTime(iso: string, now: Date = new Date()): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  const daysAgo = Math.round((startOfLocalDay(now) - startOfLocalDay(at)) / 86_400_000);
  let day: string;
  if (daysAgo === 0) day = 'Today';
  else if (daysAgo === 1) day = 'Yesterday';
  else if (at.getFullYear() === now.getFullYear()) day = `${at.getDate()} ${month(at.getMonth())}`;
  else day = `${at.getDate()} ${month(at.getMonth())} ${at.getFullYear()}`;
  return `${day} · ${localTime(at)}`;
}

/** When a check was made, in full: "1 Jan 2027, 15:37". An old answer must not pass for a new one. */
export function formatCheckedAt(iso: string): string {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : `${at.getDate()} ${month(at.getMonth())} ${at.getFullYear()}, ${localTime(at)}`;
}

/** "320" → "₹320": a price typed as a bare number gets its sign. Anything else is shown as the brand wrote it. */
export function formatPrice(value: string): string {
  return /^\d[\d,]*(\.\d{1,2})?$/.test(value.trim()) ? `₹${value.trim()}` : value;
}

/** Journey step time: "2024-09-21" → "21 Sep 2024"; "2024-09-17T08:12" → "17 Sep 2024 · 08:12". */
export function formatJourneyDate(iso: string): string {
  if (DATE_ONLY.test(iso)) return formatDate(iso);
  const at = new Date(iso);
  return Number.isNaN(at.getTime())
    ? iso
    : `${at.getDate()} ${month(at.getMonth())} ${at.getFullYear()} · ${localTime(at)}`;
}

/** 1 → "1 time", 142 → "142 times". */
export function formatTimes(count: number): string {
  return count === 1 ? '1 time' : `${count.toLocaleString('en-IN')} times`;
}

/** Local calendar date as YYYY-MM-DD, the format date inputs use. */
export function todayIso(now: Date = new Date()): string {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
