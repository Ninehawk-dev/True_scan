import { describe, expect, it } from 'vitest';
import { memoryHistory } from '../test/memoryHistory';
import { markRecalled, recordScan } from './recordScan';
import type { VerificationResult } from './types';

const result = { code: 'AB-1', verdict: 'registered', state: 'registered', firstScan: true, scanCount: 1, flags: [], product: { name: 'Serum', expiryDate: '2028-01-01' } } as unknown as VerificationResult;

describe('the history rows', () => {
  it('keep the expiry date, and whether the pack is recalled', () => {
    const history = memoryHistory();
    const first = recordScan(result, history);
    recordScan(result, history);
    expect(history.read()[0]).toMatchObject({ expiryDate: '2028-01-01' });
    markRecalled(first.scanId, true, history);
    expect(history.read().map((row) => Boolean(row.recalled))).toEqual([false, true]);
    markRecalled(first.scanId, false, history); // the brand ended the recall
    expect(history.read().map((row) => Boolean(row.recalled))).toEqual([false, false]);
    markRecalled(undefined, true, history);
    expect(history.read()).toHaveLength(2);
  });
});
