import { beforeEach, describe, expect, it } from 'vitest';
import { clearQrLink, linkScanToQr, linkedQrToken } from './qrLink';

const TOKEN = 'ABCDEFGHIJKLMNOPQRST';
const T0 = 1_800_000_000_000;

describe('the QR a scan was started from', () => {
  beforeEach(() => clearQrLink());

  it('is kept for the scan that follows, then cleared', () => {
    expect(linkedQrToken(T0)).toBeUndefined();
    linkScanToQr(TOKEN, T0);
    expect(linkedQrToken(T0 + 60_000)).toBe(TOKEN);
    clearQrLink();
    expect(linkedQrToken(T0 + 60_000)).toBeUndefined();
  });

  it('no longer speaks for a scan started long after the QR was opened', () => {
    linkScanToQr(TOKEN, T0);
    expect(linkedQrToken(T0 + 15 * 60_000)).toBe(TOKEN);
    expect(linkedQrToken(T0 + 15 * 60_000 + 1)).toBeUndefined();
    expect(linkedQrToken(T0 - 1)).toBeUndefined(); // a clock that went backwards
  });

  it('keeps only what looks like a label token', () => {
    for (const bad of ['', 'short', '<script>alert(1)</script>', 'has space in it 1234', 'A'.repeat(41)]) {
      linkScanToQr(bad, T0);
      expect(linkedQrToken(T0)).toBeUndefined();
    }
  });

  it('ignores anything else left under its key', () => {
    sessionStorage.setItem('truescan.qrLink', 'not json');
    expect(linkedQrToken(T0)).toBeUndefined();
    sessionStorage.setItem('truescan.qrLink', JSON.stringify({ token: '<b>', at: T0 }));
    expect(linkedQrToken(T0)).toBeUndefined();
  });
});
