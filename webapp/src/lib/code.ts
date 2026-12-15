const TRUESCAN_CODE = /TS-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{2}/;

/**
 * Normalise a scanned or typed code: trim, uppercase, and pull a TrueScan code
 * out of a longer payload such as a QR that encodes a URL.
 */
export function normalizeCode(raw: string): string {
  const upper = raw.trim().toUpperCase();
  return upper.match(TRUESCAN_CODE)?.[0] ?? upper;
}
