import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { artChangeOpen, byDueDate, isFinished, isOverdue, jobMatches, printsItself, vendorGroup } from './jobs';
import type { PrintJob } from './types';

const counts = (pending: number) => ({ assigned: 10, pending, printed_ok: 10 - pending, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0 });
const job = (over: Partial<PrintJob> = {}) =>
  ({
    id: 1, name: 'July run', status: 'draft', legacy: false, vendor_id: null, vendor_name: null, counts: counts(10), downloads: [], declarations: [], due_on: null,
    created_at: '2026-12-01T10:00:00', first_serial: 'FS-00001', last_serial: 'FS-00010', product: { name: 'Face Serum', batch_no: 'B7' }, ...over,
  }) as unknown as PrintJob;
const download = [{ file: 0 }] as unknown as PrintJob['downloads'];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T12:00:00'));
});
afterEach(() => vi.useRealTimers());

describe('a job the brand prints itself', () => {
  it('is one with no vendor and a print file already taken', () => {
    expect(printsItself(job())).toBe(false); // can still go to a vendor
    expect(printsItself(job({ downloads: download }))).toBe(true);
    expect(printsItself(job({ downloads: download, vendor_id: 4, status: 'offered' }))).toBe(false);
  });

  it('is finished when every label is declared, though its status stays draft', () => {
    expect(isFinished(job({ downloads: download, counts: counts(3) }))).toBe(false);
    expect(isFinished(job({ downloads: download, counts: counts(0) }))).toBe(true);
    expect(isFinished(job({ status: 'closed', vendor_id: 4 }))).toBe(true);
  });
});

describe('due dates', () => {
  it('are past only for a job that still has work in it', () => {
    expect(isOverdue(job({ due_on: '2026-12-31' }))).toBe(true);
    expect(isOverdue(job({ due_on: '2027-01-01' }))).toBe(false); // today still counts
    expect(isOverdue(job({ due_on: '2026-12-31', status: 'closed' }))).toBe(false);
    expect(isOverdue(job())).toBe(false);
  });

  it('put the earliest first and jobs without a date last', () => {
    const list = [job({ id: 1 }), job({ id: 2, due_on: '2027-02-01' }), job({ id: 3, due_on: '2027-01-05' }), job({ id: 4, created_at: '2026-12-09T10:00:00' })];
    expect(list.sort(byDueDate).map((j) => j.id)).toEqual([3, 2, 4, 1]);
  });
});

describe('finding a job', () => {
  it('works by name, batch, or a serial inside it', () => {
    expect(jobMatches(job(), 'july')).toBe(true);
    expect(jobMatches(job(), 'b7')).toBe(true);
    expect(jobMatches(job(), 'FS-00005')).toBe(true);
    expect(jobMatches(job(), 'FS-00011')).toBe(false);
    expect(jobMatches(job(), '5')).toBe(false); // one number matches too much
  });
});

it('says where a job stands for the vendor', () => {
  expect(vendorGroup(job({ status: 'offered' }))).toBe('offered');
  expect(vendorGroup(job({ status: 'accepted' }))).toBe('printing');
  expect(vendorGroup(job({ status: 'in_progress', counts: counts(0) }))).toBe('ready');
  expect(vendorGroup(job({ status: 'closed', counts: counts(0) }))).toBe('closed');
});

it('asks about changed artwork until it is kept, and again after the next change', () => {
  expect(artChangeOpen(job())).toBe(false);
  expect(artChangeOpen(job({ art_changed_at: '2026-12-02T10:00:00' }))).toBe(true);
  expect(artChangeOpen(job({ art_changed_at: '2026-12-02T10:00:00', art_kept_at: '2026-12-02T11:00:00' }))).toBe(false);
  expect(artChangeOpen(job({ art_changed_at: '2026-12-03T10:00:00', art_kept_at: '2026-12-02T11:00:00' }))).toBe(true);
});
