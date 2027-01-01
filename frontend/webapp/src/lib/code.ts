const TRUESCAN_CODE = /TS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{2}/;

/**
 * Normalise a scanned or typed code: trim, uppercase, and pull a TrueScan code
 * out of a longer payload such as a QR that encodes a URL.
 */
export function normalizeCode(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return upper.match(TRUESCAN_CODE)?.[0] ?? upper;
}

/** The stand-in codes of a check that named no label ("unread-12"). They belong to no brand. */
const NO_LABEL = /^(UNREGISTERED|UNREAD)-\d+$/i;

/** Whether this code names a label, so a report about it reaches that label's brand. */
export function namesLabel(code: string | undefined): code is string {
  return code !== undefined && code !== '' && !NO_LABEL.test(code);
}
