import { describe, expect, it } from 'vitest';
import { niceScale } from '../components/ScanChart';
import { formatDate, parseUtc, reasonLabel, resultLabel, serialRange, temporaryPassword, toCsv, verdictLabel } from './format';

describe('parseUtc', () => {
  it('treats the engine’s zone-less datetimes as UTC', () => {
    expect(parseUtc('2026-09-15T19:14:06.105645').toISOString()).toBe('2026-09-15T19:14:06.105Z');
  });

  it('keeps an explicit zone', () => {
    expect(parseUtc('2026-09-15T19:14:06+05:30').toISOString()).toBe('2026-09-15T13:44:06.000Z');
  });
});

describe('formatDate', () => {
  it('shows calendar dates without shifting them across time zones', () => {
    expect(formatDate('2026-09-01')).toBe('1 Sep 2026');
    expect(formatDate(null)).toBe('—');
  });
});

describe('serialRange', () => {
  it('pads serial numbers to the chosen digits', () => {
    expect(serialRange('PT-', 1, 4, 12)).toEqual(['PT-0001', 'PT-0012']);
    expect(serialRange('', 995, 3, 5)).toEqual(['995', '999']);
  });
});

describe('toCsv', () => {
  it('quotes separators and neutralises spreadsheet formulas', () => {
    const csv = toCsv([{ a: '=HYPERLINK("x")', b: 'Pune, "MH"', c: null }], [
      { key: 'a', label: 'A' },
      { key: 'b', label: 'B' },
      { key: 'c', label: 'C' },
    ]);
    expect(csv).toBe(`A,B,C\r\n"'=HYPERLINK(""x"")","Pune, ""MH""",\r\n`);
  });
});

describe('temporaryPassword', () => {
  it('makes long, unambiguous, different passwords', () => {
    const a = temporaryPassword();
    const b = temporaryPassword();
    expect(a).toHaveLength(16);
    expect(a).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
    expect(a).not.toBe(b);
  });
});

describe('reasonLabel', () => {
  it('words a known reason, keeps an unknown one readable, and is null without one', () => {
    expect(reasonLabel('photo_dark')).toBe('Photo too dark');
    expect(reasonLabel('something_new')).toBe('something new');
    expect(reasonLabel(null)).toBeNull();
  });
});

describe('resultLabel', () => {
  it('uses the words the shopper read', () => {
    expect(resultLabel({ verdict: 'SUSPICIOUS', reason: 'print_pale' })).toBe('Copy suspected');
    expect(resultLabel({ verdict: 'SUSPICIOUS', reason: 'photo_dark' })).toBe('Not confirmed');
    expect(resultLabel({ verdict: 'AUTHENTIC', reason: null })).toBe('Matched');
  });

  it('says that a print looks like a copy, and never how that was seen', () => {
    for (const reason of ['colours_missing', 'colours_unreadable', 'print_mismatch', 'print_pale']) {
      expect(reasonLabel(reason)).toBe('The print looks like a copy');
    }
  });
});

describe('verdictLabel', () => {
  it('never calls a scan fake', () => {
    expect(verdictLabel('AUTHENTIC')).toBe('Matched');
    expect(verdictLabel(null)).toBe('Could not verify');
  });
});

describe('niceScale', () => {
  it('picks whole-number gridlines above the data', () => {
    expect(niceScale(0)).toEqual({ top: 4, step: 1 });
    expect(niceScale(7)).toEqual({ top: 8, step: 2 });
    expect(niceScale(39)).toEqual({ top: 40, step: 10 });
  });
});
