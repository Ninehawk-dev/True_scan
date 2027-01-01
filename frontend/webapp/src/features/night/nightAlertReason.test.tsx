import { cleanup, render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ResultReason, VerificationResult } from '../../lib/types';
import { VerificationServiceProvider } from '../../services/VerificationServiceProvider';
import { verificationService } from '../../services/verificationService';
import { NightAlert } from './NightAlert';

const notConfirmed = (reason?: ResultReason): VerificationResult => ({
  code: 'unread-3',
  verdict: 'suspicious',
  state: 'not_confirmed',
  reason,
  firstScan: false,
  scanCount: 0,
  flags: [],
});

/** The screen itself, not the aria-hidden landing mark that repeats the line while it plays. */
function show(result: VerificationResult, mode: 'code' | 'photo' = 'code') {
  render(
    <VerificationServiceProvider service={{ ...verificationService, mode }}>
      <MemoryRouter>
        <NightAlert result={result} />
      </MemoryRouter>
    </VerificationServiceProvider>,
  );
  return within(document.querySelector('.night') as HTMLElement);
}

describe('the alert says why, in words that never call the product fake', () => {
  it.each<[ResultReason, string, RegExp]>([
    ['colours_missing', 'Copy suspected', /^We found signs that this label may be a copy$/],
    ['colours_unreadable', 'Copy suspected', /^We found signs that this label may be a copy$/],
    ['print_mismatch', 'Copy suspected', /^We found signs that this label may be a copy$/],
    ['print_pale', 'Copy suspected', /^We found signs that this label may be a copy$/],
    ['no_clear_photo', 'Could not verify', /couldn't get a clear photo/],
    ['label_not_found', 'Could not verify', /couldn't find the label/],
    // Two packs to hand can cause this by mistake, so it is not worded as a copy.
    ['codes_differ', 'Could not verify', /QR you opened and the SecureCode you scanned belong to two different labels/],
  ])('%s', (reason, heading, line) => {
    const page = show(notConfirmed(reason));
    expect(page.getByRole('heading', { level: 1, name: heading })).toBeInTheDocument();
    expect(page.getByText(line)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/\bfake\b|genuine/i);
  });

  it('tells the shopper what to do about a suspected copy, and that wear can look the same', () => {
    const page = show(notConfirmed('colours_unreadable'));
    expect(page.getByText(/^This label may be a copy\..*report it so the brand can check.*worn or wet label/)).toBeInTheDocument();
  });

  it.each<ResultReason>(['colours_missing', 'colours_unreadable', 'print_mismatch', 'print_pale'])(
    'says a copy is suspected without saying what gave it away: %s',
    (reason) => {
      const page = show(notConfirmed(reason));
      expect(page.getByText('Not confirmed')).toBeInTheDocument();
      expect(document.body.textContent ?? '').not.toMatch(/colour|pale|pattern|square|grid|match/i);
    },
  );

  const buttons = (page: ReturnType<typeof show>) => page.getAllByRole('button').map((button) => button.textContent);

  it('puts a report first for a suspected copy, and another scan first where a new photo may change the answer', () => {
    expect(buttons(show(notConfirmed('print_pale'), 'photo'))).toEqual(['Report this product', 'Try scanning again']);
    cleanup();
    for (const reason of ['no_clear_photo', 'label_not_found', 'codes_differ', undefined] as const) {
      expect(buttons(show(notConfirmed(reason), 'photo'))).toEqual(['Try scanning again', 'Report this product']);
      cleanup();
    }
    expect(buttons(show({ ...notConfirmed(), verdict: 'not_found', state: 'not_registered' }, 'photo'))[0]).toBe('Try scanning again');
  });

  it('says plainly that the brand stopped a code, and names the tab after the heading', () => {
    const page = show({ ...notConfirmed(), state: 'withdrawn', scannedAt: '2027-01-01T10:07:00' }, 'photo');
    expect(page.getByRole('heading', { level: 1, name: 'Code stopped by the brand' })).toBeInTheDocument();
    expect(page.getByText('The brand has withdrawn this code')).toBeInTheDocument();
    expect(page.getByText('1 Jan 2027, 10:07')).toBeInTheDocument();
    expect(document.title).toContain('Code stopped by the brand');
    expect(buttons(page)[0]).toBe('Report this product');
  });

  it('keeps the general line when the server gave no reason', () => {
    const page = show(notConfirmed());
    expect(page.getByText("We couldn't confirm this label")).toBeInTheDocument();
  });

  it('asks for daylight and a steady phone when no clear photo was had', () => {
    const page = show(notConfirmed('no_clear_photo'));
    expect(page.getByText(/daylight, holding the phone steady until the label looks sharp/)).toBeInTheDocument();
  });
});
