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
  it.each<[ResultReason, RegExp]>([
    ['colours_missing', /colours are missing, as on a black-and-white copy/],
    ['colours_unreadable', /colours can't be read/],
    ['print_mismatch', /doesn't match the brand's record/],
    ['no_clear_photo', /couldn't get a clear photo/],
    ['label_not_found', /couldn't find the label/],
  ])('%s', (reason, line) => {
    const page = show(notConfirmed(reason));
    expect(page.getByRole('heading', { level: 1, name: 'Could not verify' })).toBeInTheDocument();
    expect(page.getByText(line)).toBeInTheDocument();
    expect(document.body.textContent ?? '').not.toMatch(/\bfake\b|genuine/i);
  });

  it('keeps the general line when the server gave no reason', () => {
    const page = show(notConfirmed());
    expect(page.getByText("The print didn't match closely enough")).toBeInTheDocument();
  });

  it('asks for daylight and a steady phone when no clear photo was had', () => {
    const page = show(notConfirmed('no_clear_photo'));
    expect(page.getByText(/daylight, holding the phone steady about 10–15 cm/)).toBeInTheDocument();
  });
});
