import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerificationResult } from '../../lib/types';
import { setCalibratedDemo } from '../../services/demoMode';
import { saveResult } from '../../lib/resultCache';
import { renderApp } from '../../test/renderApp';
import { NightGenuine } from './NightGenuine';

const lookupRecall = vi.fn();
vi.mock('../../services/recallService', () => ({ lookupRecall: (code: string) => lookupRecall(code) }));
vi.mock('../../services/storefrontService', () => ({ fetchStorefront: () => Promise.resolve(null) }));

afterEach(() => {
  lookupRecall.mockReset();
  setCalibratedDemo(false);
  document.documentElement.removeAttribute('data-night');
});

const genuine: VerificationResult = {
  code: 'LQ-33445500009',
  verdict: 'authentic',
  firstScan: true,
  scanCount: 1,
  flags: [],
  product: {
    id: '7',
    name: 'Cap Seal',
    brand: 'NINEHAWK',
    images: [],
    volume: '500 ml',
    batchNo: 'LQ-09',
    mfgDate: '2026-09-01',
    expiryDate: '2028-09-30',
    mrp: '₹499',
    origin: 'Indore, IN',
    description: 'Seal',
    sellers: [],
  },
};

const show = (result: VerificationResult) => {
  lookupRecall.mockResolvedValue(null);
  return render(
    <MemoryRouter>
      <NightGenuine result={result} />
    </MemoryRouter>,
  );
};

describe('the calibrated demo verdict screen', () => {
  it('is what every shopper sees, demo mode or not', async () => {
    saveResult(genuine);
    lookupRecall.mockResolvedValue(null);

    renderApp('/result/LQ-33445500009');
    expect(await screen.findByRole('heading', { level: 1, name: 'Genuine' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
    cleanup();

    // Demo mode changes which service answers, not which screens are shown.
    setCalibratedDemo(true);
    saveResult(genuine);
    renderApp('/result/LQ-33445500009');
    expect(await screen.findByRole('heading', { name: 'Cap Seal 500 ml' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
  });

  it('shows the pack’s details and the serial of the unit scanned', async () => {
    show(genuine);
    expect(await screen.findByRole('heading', { name: 'Cap Seal 500 ml' })).toBeInTheDocument();
    expect(screen.getByText('LQ-33445500009')).toBeInTheDocument();
    expect(screen.getByText('LQ-09')).toBeInTheDocument();
    expect(screen.getByText('Sep 2028')).toBeInTheDocument();
    expect(screen.getByText(/first scan of this code/)).toBeInTheDocument();
  });

  it('darkens the app frame while it is on screen, and puts it back after', async () => {
    const { unmount } = show(genuine);
    await screen.findByRole('heading', { name: 'Cap Seal 500 ml' });
    expect(document.documentElement.getAttribute('data-night')).toBe('on');
    unmount();
    expect(document.documentElement.getAttribute('data-night')).toBeNull();
  });

  it('lets an expired pack take the screen, and drops the offer with it', async () => {
    const expired: VerificationResult = {
      ...genuine,
      product: { ...genuine.product!, expiryDate: '2026-01-31' },
      offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off your next pack' },
    };
    show(expired);
    expect(await screen.findByRole('heading', { name: "Don't use this product" })).toBeInTheDocument();
    expect(screen.getByText('✓ The code is genuine')).toBeInTheDocument();
    expect(screen.queryByText('10% off your next pack')).toBeNull();
  });

  it('puts a recall above everything, in its own band', async () => {
    lookupRecall.mockResolvedValue({
      id: 1,
      severity: 'quality',
      headline: 'A notice about this batch',
      verifiedLine: 'The code is genuine — it is a real NINEHAWK pack.',
      reason: 'A cap liner fault in this batch can let the seal loosen.',
      action: 'stop using it, keep the pack, and return it for a refund.',
      scopeLabel: 'batch LQ-09',
      serial: 'LQ-33445500009',
      recalledOn: '2026-09-28',
      brandName: 'NINEHAWK',
      contactLabel: 'Contact NINEHAWK',
    });
    render(
      <MemoryRouter>
        <NightGenuine result={genuine} />
      </MemoryRouter>,
    );
    const band = await screen.findByLabelText('Recall notice');
    expect(band).toHaveClass('night-band-warn');
    expect(screen.getByText('✓ The code is genuine')).toBeInTheDocument();
  });

  it('carries the language to the product and journey pages', async () => {
    setCalibratedDemo(true);
    renderApp('/product/aurora-vitamin-c-serum');
    expect(await screen.findByRole('heading', { name: 'Aurora Vitamin C Serum' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
    cleanup();

    renderApp('/product/aurora-vitamin-c-serum/journey');
    expect(await screen.findByText('Manufactured')).toBeInTheDocument();
    expect(document.querySelector('.night-trail')).not.toBeNull();
  });

  it('carries the same language on the product page outside demo mode', async () => {
    renderApp('/product/aurora-vitamin-c-serum');
    expect(await screen.findByRole('heading', { name: 'Aurora Vitamin C Serum' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
  });

  it('lands the verdict on every scan, and stays still when a result is revisited', async () => {
    lookupRecall.mockResolvedValue(null);
    const phase = () => (document.querySelector('.night-mark') as HTMLElement | null)?.dataset.phase ?? 'none';
    const at = (key: string, fresh: boolean) =>
      render(
        <MemoryRouter
          initialEntries={[{ pathname: '/result/LQ-33445500009', key, state: fresh ? { fresh: true } : undefined }]}
        >
          <NightGenuine result={genuine} />
        </MemoryRouter>,
      );

    const first = at('scan-1', true);
    await waitFor(() => expect(phase()).toBe('resolve'));
    first.unmount();

    // The same label scanned again is a new navigation, so it lands again.
    const second = at('scan-2', true);
    await waitFor(() => expect(phase()).toBe('resolve'));
    second.unmount();

    // Back into the first result: already landed, so the mark stays off.
    const back = at('scan-1', true);
    await screen.findByRole('heading', { name: 'Cap Seal 500 ml' });
    expect(phase()).toBe('hidden');
    back.unmount();

    // Opened without a verdict having just arrived.
    at('scan-3', false);
    await screen.findByRole('heading', { name: 'Cap Seal 500 ml' });
    expect(phase()).toBe('hidden');
  });
});
