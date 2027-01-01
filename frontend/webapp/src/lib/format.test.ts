import { describe, expect, it } from 'vitest';
import { formatCheckedAt, formatDate, formatJourneyDate, formatMonthYear, formatPrice, formatScanTime, formatTimes, todayIso } from './format';

describe('a price and the time of a check', () => {
  it('adds the sign to a bare number only', () => {
    expect(formatPrice('320')).toBe('₹320');
    expect(formatPrice('1,299.50')).toBe('₹1,299.50');
    expect(formatPrice('₹499')).toBe('₹499');
    expect(formatPrice('Rs 40 per strip')).toBe('Rs 40 per strip');
  });
  it('gives the full day and time', () => {
    expect(formatCheckedAt('2027-01-01T15:37:00')).toBe('1 Jan 2027, 15:37');
    expect(formatCheckedAt('soon')).toBe('soon');
  });
});

describe('format helpers', () => {
  it('formats ISO dates as on packs', () => {
    expect(formatDate('2024-09-17')).toBe('17 Sep 2024');
    expect(formatMonthYear('2026-09-30')).toBe('Sep 2026');
    expect(formatDate('not a date')).toBe('not a date');
  });

  it('formats scan times relative to now', () => {
    const now = new Date(2026, 8, 13, 12, 0);
    expect(formatScanTime(new Date(2026, 8, 13, 9, 41).toISOString(), now)).toBe('Today · 09:41');
    expect(formatScanTime(new Date(2026, 8, 12, 18, 20).toISOString(), now)).toBe('Yesterday · 18:20');
    expect(formatScanTime(new Date(2026, 8, 9, 14, 5).toISOString(), now)).toBe('9 Sep · 14:05');
    expect(formatScanTime(new Date(2025, 11, 31, 8, 0).toISOString(), now)).toBe('31 Dec 2025 · 08:00');
  });

  it('formats journey dates with and without a time', () => {
    expect(formatJourneyDate('2024-09-21')).toBe('21 Sep 2024');
    expect(formatJourneyDate('2024-09-17T08:12')).toBe('17 Sep 2024 · 08:12');
  });

  it('pluralises scan counts', () => {
    expect(formatTimes(1)).toBe('1 time');
    expect(formatTimes(142)).toBe('142 times');
  });

  it('gives the local date for date inputs', () => {
    expect(todayIso(new Date(2026, 0, 5))).toBe('2026-01-05');
  });
});
