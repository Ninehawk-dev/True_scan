import { describe, expect, it } from 'vitest';
import { activityDetails, activityText, platformText } from './activityWords';
import type { AuditEvent, BrandActivityEvent } from './types';

const event = (action: string, over: Partial<BrandActivityEvent> = {}) => ({ seq: 1, at: '2026-12-01T10:00:00', actor: 'boss', role: 'brand_admin', action, target: null, ...over }) as BrandActivityEvent;

describe('activityText', () => {
  it('says what happened with names, for the brand and for the vendor', () => {
    const names = { 'job:7': 'July run', 'brand:2': 'Aurelia', 'vendor:4': 'PrintWorks' };
    expect(activityText(event('printjob.create', { names }), 'brand')).toBe('Created the print job July run');
    expect(activityText(event('printjob.create', { names }), 'vendor')).toBe('Aurelia offered you July run');
    expect(activityText(event('printjob.reassign', { names, after: { vendor_id: 4 } }), 'brand')).toBe('Offered July run to PrintWorks');
    expect(activityText(event('printjob.declare', { names, after: { units: 1, outcome: 'rejected' } }), 'brand')).toBe('Declared 1 label of July run: rejected');
  });

  it('says who opened the account of a printing vendor: a brand, or the platform', () => {
    const names = { 'brand:2': 'Aurelia', 'vendor:4': 'PrintWorks' };
    expect(activityText(event('vendor.create', { names }), 'brand')).toBe('Added the printing vendor PrintWorks');
    expect(activityText(event('vendor.create', { names }), 'vendor')).toBe('Aurelia opened your account');
    expect(activityText(event('vendor.create', { names: { 'vendor:4': 'PrintWorks' } }), 'vendor')).toBe('Platform admin opened your account');
  });

  it('says who made, downloaded or deleted a single label', () => {
    const names = { 'pattern:5': 'AC0005' };
    expect(activityText(event('label.create', { names, after: { serials: 'AC0005' } }), 'brand')).toBe('Made the label AC0005');
    expect(activityText(event('label.download', { names, after: { file: 'label-pdf' } }), 'brand')).toBe('Downloaded a print file of AC0005');
    expect(activityText(event('label.delete', { before: { serials: 'AC0005' } }), 'brand')).toBe('Deleted the label AC0005');
  });

  it('still reads as words when nothing but the action is known', () => {
    expect(activityText(event('printjob.close'), 'brand')).toBe('Closed a print job');
    expect(activityText(event('something.brand_new'), 'brand')).toBe('Something brand new');
  });

  it("tells a brand that staff passed a shopper's report on", () => {
    const names = { 'report:9': 'R-00009' };
    expect(activityText(event('report.pass_on', { names }), 'brand')).toBe("Platform admin passed on a shopper's report: R-00009");
    expect(platformText({ ...event('report.pass_on', { names }), actor: { username: 'root' } } as unknown as AuditEvent)).toBe("Passed on a shopper's report: R-00009");
  });
});

it('shows only details a person understands, old and new', () => {
  const lines = activityDetails(event('printjob.placement', { before: { x_mm: 3, token: 'abc' }, after: { x_mm: 5, token: 'def' } }));
  expect(lines).toEqual([{ label: 'From the left (mm)', value: '3 → 5' }]);
});
