import { createStore } from './storage';
import type { ScanRecord, VerificationResult } from './types';

interface HistoryRows {
  read(): ScanRecord[];
  write(records: ScanRecord[]): void;
}

export const UNKNOWN_PRODUCT = 'Unknown product';
let nextScanId = 1;

/** Writes a check to this phone's history, and gives the answer that row's id and time. */
export function recordScan(result: VerificationResult, history: HistoryRows, scannedAt: Date = new Date(), prefix = 'scan'): VerificationResult {
  const id = `${prefix}-${scannedAt.getTime()}-${nextScanId++}`;
  const at = scannedAt.toISOString();
  const row: ScanRecord = {
    id,
    code: result.code,
    productName: result.product?.name ?? UNKNOWN_PRODUCT,
    scannedAt: at,
    verdict: result.verdict,
    ...(result.product?.expiryDate ? { expiryDate: result.product.expiryDate } : {}),
  };
  history.write([row, ...history.read()]);
  return { ...result, scanId: id, scannedAt: at };
}

/** Keeps on a history row whether its pack is recalled, so the list doesn't show a recalled pack as all well. */
export function markRecalled(scanId: string | undefined, recalled: boolean, history: HistoryRows = createStore<ScanRecord[]>('truescan.history', [])): void {
  const rows = history.read();
  const row = rows.find((one) => one.id === scanId);
  if (!row || Boolean(row.recalled) === recalled) return;
  history.write(rows.map((one) => (one.id === scanId ? { ...one, recalled } : one)));
}
