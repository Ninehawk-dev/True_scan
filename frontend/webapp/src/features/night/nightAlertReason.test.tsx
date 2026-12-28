import { render, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import type { ResultReason, VerificationResult } from '../../lib/types';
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
function show(result: VerificationResult) {
  render(
    <MemoryRouter>
      <NightAlert result={result} />
    </MemoryRouter>,
  );
  return within(document.querySelector('.night') as HTMLElement);
}

describe('the alert says why, in words that never call the product fake', () => {
  it.each<[ResultReason, string, RegExp]>([
    ['colours_missing', 'Copy suspected', /colours are missing, as on a black-and-white copy/],
    ['colours_unreadable', 'Copy suspected', /colours don't read like an original print/],
    ['print_mismatch', 'Copy suspected', /doesn't match the brand's record/],
    ['print_pale', 'Copy suspected', /pattern printed paler than an original print/],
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
    expect(page.getByText(/looks like a copy.*report it so the brand can check.*worn or wet label/)).toBeInTheDocument();
  });

  it('keeps the general line when the server gave no reason', () => {
    const page = show(notConfirmed());
    expect(page.getByText("The print didn't match closely enough")).toBeInTheDocument();
  });

  it('asks for daylight and a steady phone when no clear photo was had', () => {
    const page = show(notConfirmed('no_clear_photo'));
    expect(page.getByText(/daylight, holding the phone steady until the label looks sharp/)).toBeInTheDocument();
  });
});
