import { describe, expect, it } from 'vitest';
import { normalizeCode } from './code';

describe('normalizeCode', () => {
  it('trims and uppercases', () => {
    expect(normalizeCode('  ts-4xk9-2210-qw ')).toBe('TS-4XK9-2210-QW');
  });

  it('extracts a TrueScan code from a longer QR payload', () => {
    expect(normalizeCode('https://verify.example/v/TS-4XK9-2210-QW?src=qr')).toBe('TS-4XK9-2210-QW');
  });

  it('passes other barcodes through', () => {
    expect(normalizeCode('8901234567890')).toBe('8901234567890');
  });
});
