import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { VerificationResult } from '../../lib/types';
import { setCalibratedDemo } from '../../services/demoMode';
import { saveResult } from '../../lib/resultCache';
import { VerificationServiceProvider } from '../../services/VerificationServiceProvider';
import { createMockVerificationService } from '../../services/verificationService';
import { memoryHistory } from '../../test/memoryHistory';
import { renderApp } from '../../test/renderApp';
import { NightRegistered, RECALL_WAIT_MS } from './NightRegistered';

const lookupRecall = vi.fn();
vi.mock('../../services/recallService', () => ({ lookupRecall: (code: string) => lookupRecall(code) }));
vi.mock('../../services/storefrontService', () => ({ fetchStorefront: () => Promise.resolve(null) }));

afterEach(() => {
  lookupRecall.mockReset();
  setCalibratedDemo(false);
  document.documentElement.removeAttribute('data-night');
});

const registered: VerificationResult = {
  code: 'LQ-33445500009',
  verdict: 'registered',
  state: 'registered',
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
      <NightRegistered result={result} />
    </MemoryRouter>,
  );
};

describe('the calibrated demo verdict screen', () => {
  it('is what every shopper sees, demo mode or not', async () => {
    saveResult(registered);
    lookupRecall.mockResolvedValue(null);

    renderApp('/result/LQ-33445500009');
    expect(await screen.findByRole('heading', { level: 1, name: 'Registered' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
    cleanup();

    // Demo mode changes which service answers, not which screens are shown.
    setCalibratedDemo(true);
    saveResult(registered);
    renderApp('/result/LQ-33445500009');
    expect(await screen.findByRole('heading', { name: 'Cap Seal 500 ml' })).toBeInTheDocument();
    expect(document.querySelector('.night')).not.toBeNull();
  });

  it('shows the pack’s details and the serial of the unit scanned', async () => {
    show(registered);
    expect(await screen.findByRole('heading', { name: 'Cap Seal 500 ml' })).toBeInTheDocument();
    expect(screen.getByText('LQ-33445500009')).toBeInTheDocument();
    expect(screen.getByText('LQ-09')).toBeInTheDocument();
    expect(screen.getByText('Sep 2028')).toBeInTheDocument();
    expect(screen.getByText('First check of this code')).toBeInTheDocument();
    expect(screen.getByText(/does not prove the pack itself is original/)).toBeInTheDocument();
  });

  it('warns, in place of the many-checks note, when other scans of the label looked like copies', async () => {
    show({ ...registered, firstScan: false, scanCount: 4, manyChecks: true, flagged: true });
    expect(await screen.findByText(/Copies of this label may be on sale/)).toBeInTheDocument();
    expect(screen.queryByText(/checked many times/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Registered' })).toBeInTheDocument();
    expect(screen.queryByText(/fake|genuine/i)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Report this product' })).toBeInTheDocument();
  });

  it('darkens the app frame while it is on screen, and puts it back after', async () => {
    const { unmount } = show(registered);
    await screen.findByRole('heading', { name: 'Cap Seal 500 ml' });
    expect(document.documentElement.getAttribute('data-night')).toBe('on');
    unmount();
    expect(document.documentElement.getAttribute('data-night')).toBeNull();
  });

  it('lets an expired pack take the screen, and drops the offer with it', async () => {
    const expired: VerificationResult = {
      ...registered,
      product: { ...registered.product!, expiryDate: '2026-01-31' },
      offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off your next pack' },
    };
    show(expired);
    expect(await screen.findByRole('heading', { name: "Don't use this product" })).toBeInTheDocument();
    expect(screen.getByText(/This pack expired in Jan 2026/)).toBeInTheDocument();
    expect(screen.queryByText('10% off your next pack')).toBeNull();
  });

  it('does not say Registered, nor show an offer, while the safety notices are still being asked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      lookupRecall.mockReturnValue(new Promise(() => {}));
      render(
        <MemoryRouter>
          <NightRegistered result={{ ...registered, offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off' } }} />
        </MemoryRouter>,
      );
      expect(screen.getByRole('heading', { name: 'Checking for safety notices' })).toBeInTheDocument();
      expect(screen.queryByText('Registered')).toBeNull();

      // No answer in time: the result is shown, and so is the fact that the notices are not known.
      await act(() => vi.advanceTimersByTimeAsync(RECALL_WAIT_MS + 50));
      expect(screen.getByRole('heading', { name: 'Registered' })).toBeInTheDocument();
      expect(screen.getByText(/Couldn't check for safety notices on this pack/)).toBeInTheDocument();
      expect(screen.queryByText('10% off')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lands an expired pack on the warning at once, never on the tick', async () => {
    lookupRecall.mockReturnValue(new Promise(() => {}));
    const expired = { ...registered, product: { ...registered.product!, expiryDate: '2026-01-31' } };
    render(
      <MemoryRouter initialEntries={[{ pathname: '/result/X', key: 'expired-1', state: { fresh: true } }]}>
        <NightRegistered result={expired} />
      </MemoryRouter>,
    );
    const mark = () => document.querySelector('.night-mark') as HTMLElement;
    await waitFor(() => expect(mark().dataset.phase).toBe('resolve'));
    expect(mark().dataset.tone).toBe('bad');
    expect(mark().querySelector('.night-mark-word')?.textContent).toBe("Don't use this product");
  });

  it('warns on the product page too, without the green pill or the warranty', async () => {
    lookupRecall.mockResolvedValue(null);
    const service = createMockVerificationService({ delayMs: 0, history: memoryHistory() });
    const old = { ...registered.product!, expiryDate: '2026-01-31' };
    saveResult({ ...registered, product: old });
    renderApp('/product/7', { ...service, getProduct: () => Promise.resolve(old) });
    expect(await screen.findByLabelText('Expiry warning')).toBeInTheDocument();
    expect(screen.queryByText('Registered')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Register warranty' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Trace journey' })).toBeInTheDocument();
  });

  it('keeps the way to the brand’s shop on an offer, and counts the tap', async () => {
    const trackOffer = vi.fn().mockResolvedValue(undefined);
    lookupRecall.mockResolvedValue(null);
    render(
      <VerificationServiceProvider service={{ ...createMockVerificationService(), trackOffer }}>
        <MemoryRouter>
          <NightRegistered result={{ ...registered, offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off', ctaUrl: 'https://shop.example/' } }} />
        </MemoryRouter>
      </VerificationServiceProvider>,
    );
    const link = await screen.findByRole('link', { name: 'Shop now' });
    expect(link).toHaveAttribute('href', 'https://shop.example/');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(trackOffer).toHaveBeenCalledWith('3', 'click');
  });

  it('puts a recall above everything, in its own band', async () => {
    lookupRecall.mockResolvedValue({
      id: 1,
      severity: 'quality',
      headline: 'A notice about this batch',
      verifiedLine: 'NINEHAWK has recalled this batch.',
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
        <NightRegistered result={registered} />
      </MemoryRouter>,
    );
    const band = await screen.findByLabelText('Recall notice');
    expect(band).toHaveClass('night-band-warn');
    expect(screen.getByText('NINEHAWK has recalled this batch.')).toBeInTheDocument();
    expect(screen.queryByText(/genuine/i)).toBeNull();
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
          <NightRegistered result={registered} />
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
