/**
 * The QR a scan was started from. A label's QR and its SecureCode are printed as one mark, so when
 * a shopper opens the QR page and then scans, the server checks that both name the same label
 * (backend app.py, `qr_token`). The token is the one already in the page address; it is kept for
 * this tab only, and only for the scan that follows.
 */
const KEY = 'truescan.qrLink';
/** A QR opened longer ago than this no longer speaks for the next scan (the server's scan window). */
const MAX_AGE_MS = 15 * 60 * 1000;
const TOKEN = /^[A-Za-z2-7]{8,40}$/;

interface Link {
  token: string;
  at: number;
}

function store(): Storage | undefined {
  try {
    return typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  } catch {
    return undefined; // storage blocked: the scan still works, just without the link
  }
}

export function linkScanToQr(token: string, now: number = Date.now()): void {
  if (!TOKEN.test(token)) return;
  try {
    store()?.setItem(KEY, JSON.stringify({ token, at: now } satisfies Link));
  } catch {
    // Full or blocked storage: nothing to do.
  }
}

export function linkedQrToken(now: number = Date.now()): string | undefined {
  try {
    const raw = store()?.getItem(KEY);
    if (!raw) return undefined;
    const link: unknown = JSON.parse(raw);
    if (typeof link !== 'object' || link === null) return undefined;
    const { token, at } = link as Partial<Link>;
    if (typeof token !== 'string' || typeof at !== 'number' || !TOKEN.test(token)) return undefined;
    return now - at <= MAX_AGE_MS && now >= at ? token : undefined;
  } catch {
    return undefined;
  }
}

/** Called when a scan ends with an answer: the next scan starts on its own. */
export function clearQrLink(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    // Nothing kept, nothing to clear.
  }
}
