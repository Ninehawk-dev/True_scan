import { createStore } from './storage';
import type { ScanRecord, VerificationResult } from './types';
import { isRegisteredVerdict, upgradeResult } from './verdict';

// Results by code, so /result/:code survives a reload and the product pages know the
// label last scanned, without re-running verification (which would log another scan).
const store = createStore<Record<string, VerificationResult>>('truescan.results', {});

/** The last answers one by one, newest first: the same label can be answered differently on another day. */
const scans = createStore<VerificationResult[]>('truescan.scans', []);
const SCANS_KEPT = 30;

export function saveResult(result: VerificationResult): void {
  store.write({ ...store.read(), [result.code]: result });
  if (!result.scanId) return;
  const others = scans.read().filter((saved) => saved.scanId !== result.scanId);
  scans.write([result, ...others].slice(0, SCANS_KEPT));
}

export function getResult(code: string): VerificationResult | undefined {
  const saved = store.read()[code];
  return saved ? upgradeResult(saved) : undefined;
}

/** The answer of one particular check. */
export function getScan(scanId: string): VerificationResult | undefined {
  const saved = scans.read().find((result) => result.scanId === scanId);
  return saved ? upgradeResult(saved) : undefined;
}

/** The page that shows exactly this answer. */
export function resultPath({ code, scanId }: Pick<VerificationResult, 'code' | 'scanId'>): string {
  const path = `/result/${encodeURIComponent(code)}`;
  return scanId ? `${path}?scan=${encodeURIComponent(scanId)}` : path;
}

/**
 * Where each history row leads, by row id. A row whose own answer is gone opens the label's latest
 * answer only when both say the same; otherwise it has no page, so a failed check can never open green.
 */
export function pathsForRecords(records: ScanRecord[]): Map<string, string> {
  const own = new Set(scans.read().map((result) => result.scanId));
  const latest = store.read();
  const paths = new Map<string, string>();
  for (const record of records) {
    const same = latest[record.code];
    if (own.has(record.id)) paths.set(record.id, resultPath({ code: record.code, scanId: record.id }));
    else if (same && isRegisteredVerdict(same.verdict) === isRegisteredVerdict(record.verdict)) paths.set(record.id, resultPath({ code: record.code }));
  }
  return paths;
}

/** The result this device holds for a product, preferring a registered one. */
export function resultForProduct(productId: string): VerificationResult | undefined {
  const matches = Object.values(store.read()).filter((result) => result.product?.id === productId).map(upgradeResult);
  return matches.find((result) => result.verdict === 'registered') ?? matches[0];
}
