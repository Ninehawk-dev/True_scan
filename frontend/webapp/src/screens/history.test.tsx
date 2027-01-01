import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { saveResult } from '../lib/resultCache';
import type { ScanRecord, VerificationResult } from '../lib/types';
import { createMockVerificationService } from '../services/verificationService';
import { memoryHistory } from '../test/memoryHistory';
import { renderApp } from '../test/renderApp';

const row = (id: string, verdict: ScanRecord['verdict'], productName = 'Serum'): ScanRecord => ({
  id,
  code: 'AB-1',
  productName,
  scannedAt: '2026-12-30T10:07:00',
  verdict,
});
const answer = (scanId: string, verdict: 'registered' | 'suspicious'): VerificationResult => ({
  code: 'AB-1',
  scanId,
  scannedAt: '2026-12-30T10:07:00',
  verdict,
  state: verdict === 'registered' ? 'registered' : 'not_confirmed',
  firstScan: false,
  scanCount: 2,
  flags: [],
});

function show(rows: ScanRecord[]) {
  const history = memoryHistory();
  history.write(rows);
  return renderApp('/history', createMockVerificationService({ delayMs: 0, history }));
}

describe('scan history', () => {
  it('says each answer in words, and opens the answer of that very check', async () => {
    saveResult(answer('old', 'suspicious'));
    saveResult(answer('new', 'registered'));
    const { router } = show([row('new', 'registered'), row('old', 'suspicious')]);
    await userEvent.click(await screen.findByRole('button', { name: /Serum.*Not confirmed/ }));
    expect(router.state.location.search).toBe('?scan=old');
    expect(await screen.findByRole('heading', { level: 1, name: 'Could not verify' })).toBeInTheDocument();
    expect(screen.getByText('30 Dec 2026, 10:07')).toBeInTheDocument();

    // The tab returns to this same answer, not to the newest one of the code.
    await userEvent.click(screen.getByRole('link', { name: 'History' }));
    await userEvent.click(screen.getByRole('link', { name: 'Last check' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Could not verify' })).toBeInTheDocument();
  });

  it('says so when the details of an older check are gone', async () => {
    saveResult(answer('new', 'registered'));
    show([row('old', 'suspicious', 'SecureCode product')]);
    expect(await screen.findByText('The details of this older check are no longer on this phone.')).toBeInTheDocument();
    expect(screen.getByText('Unknown product')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Unknown product/ })).toBeNull();
  });

  it('opens History, not another check, for a check that is no longer kept', async () => {
    saveResult(answer('new', 'registered'));
    const { router } = renderApp('/result/AB-1?scan=long-gone');
    expect(await screen.findByRole('heading', { level: 1, name: 'Scan history' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/history');
  });

  it('shows no green for a registered pack that is recalled or has expired since', async () => {
    show([
      { ...row('a', 'registered', 'Syrup'), recalled: true },
      { ...row('b', 'registered', 'Cream'), expiryDate: '2020-01-01' },
      { ...row('c', 'registered', 'Oil'), expiryDate: '2099-01-01' },
    ]);
    expect((await screen.findByText('Syrup')).closest('li')).toHaveTextContent('Recalled');
    expect(screen.getByText('Cream').closest('li')).toHaveTextContent('Expired');
    expect(screen.getByText('Oil').closest('li')).toHaveTextContent('Registered');
    await userEvent.click(screen.getByRole('button', { name: 'Registered' }));
    expect(screen.getByText('Syrup')).toBeInTheDocument();
  });

  it('goes back from "Last check" to the answer, not to a form opened from it', async () => {
    saveResult(answer('new', 'registered'));
    const { router } = show([row('new', 'registered')]);
    await userEvent.click(await screen.findByRole('button', { name: /Serum/ }));
    await act(() => router.navigate('/product/7/warranty'));
    await userEvent.click(screen.getByRole('link', { name: 'History' }));
    expect(screen.getByRole('link', { name: 'Last check' })).toHaveAttribute('href', '/result/AB-1?scan=new');
  });
});
