import { describe, expect, it } from 'vitest';
import { getResult, getScan, pathsForRecords, resultPath, saveResult } from './resultCache';
import type { ScanRecord, VerificationResult } from './types';

const answer = (scanId: string, verdict: 'registered' | 'suspicious'): VerificationResult => ({
  code: 'AB-1',
  scanId,
  scannedAt: '2027-01-01T10:07:00.000Z',
  verdict,
  state: verdict === 'registered' ? 'registered' : 'not_confirmed',
  firstScan: false,
  scanCount: 2,
  flags: [],
});
const row = (id: string, verdict: ScanRecord['verdict'], code = 'AB-1'): ScanRecord => ({
  id,
  code,
  productName: 'Serum',
  scannedAt: '2027-01-01T10:07:00.000Z',
  verdict,
});

describe('the answers kept on this phone', () => {
  it('keeps two checks of one code apart', () => {
    saveResult(answer('one', 'suspicious'));
    saveResult(answer('two', 'registered'));
    expect(getScan('one')?.verdict).toBe('suspicious');
    expect(getScan('two')?.verdict).toBe('registered');
    expect(getResult('AB-1')?.scanId).toBe('two');
    expect(resultPath(answer('one', 'suspicious'))).toBe('/result/AB-1?scan=one');
  });

  it('never leads a check that failed to a later "Registered"', () => {
    // Saved by an older version of the app: only the newest answer of the code was kept.
    saveResult({ ...answer('x', 'registered'), scanId: undefined });
    const paths = pathsForRecords([row('failed', 'suspicious'), row('fine', 'registered'), row('gone', 'registered', 'ZZ-9')]);
    expect(paths.get('failed')).toBeUndefined();
    expect(paths.get('fine')).toBe('/result/AB-1');
    expect(paths.get('gone')).toBeUndefined();
  });

  it('keeps the last thirty', () => {
    for (let i = 0; i < 35; i += 1) saveResult(answer(`s${i}`, 'registered'));
    expect(getScan('s4')).toBeUndefined();
    expect(getScan('s5')).toBeDefined();
    expect(getScan('s34')).toBeDefined();
  });
});
