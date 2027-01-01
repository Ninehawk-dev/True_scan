import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NightRegistered } from './night/NightRegistered';
import { expiryState } from '../lib/expiry';
import type { VerificationResult } from '../lib/types';

const fetchStorefront = vi.fn();
vi.mock('../services/storefrontService', () => ({ fetchStorefront: (id: string) => fetchStorefront(id) }));
vi.mock('../services/recallService', () => ({ lookupRecall: async () => null }));

afterEach(() => {
  fetchStorefront.mockReset();
  fetchStorefront.mockResolvedValue(null); // an effect still waiting when the test ends may ask once more
  vi.useRealTimers();
});

function result(expiryDate = '2028-09-01'): VerificationResult {
  return {
    code: 'SF-0001', verdict: 'registered', state: 'registered', firstScan: true, scanCount: 1, flags: [],
    product: {
      id: '7', name: 'Serum', brand: 'NINEHAWK', images: [], sellers: [], batchNo: 'B-1',
      mfgDate: '2026-09-01', expiryDate, origin: 'India', description: 'A serum',
    },
    offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off your next order' },
  };
}
const show = (r = result()) => render(<MemoryRouter><NightRegistered result={r} /></MemoryRouter>);

describe('a brand storefront', () => {
  it('changes nothing when the brand has set nothing up', async () => {
    fetchStorefront.mockResolvedValue(null);
    show();
    expect(await screen.findByRole('heading', { name: 'Registered' })).toBeInTheDocument();
    expect(screen.getByText('10% off your next order')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Play the product demo' })).toBeNull();
    expect(screen.queryByText('You may also like')).toBeNull();
  });

  it('shows only the blocks the brand switched on', async () => {
    fetchStorefront.mockResolvedValue({
      brandName: 'NINEHAWK', videoId: 'abc123', images: [], related: [], storeUrl: 'https://example.com/shop',
      storeLabel: 'Shop NINEHAWK',
    });
    show();
    expect(await screen.findByRole('button', { name: 'Play the product demo' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Shop NINEHAWK' })).toBeInTheDocument();
    expect(screen.queryByText('You may also like')).toBeNull();
  });

  it('fetches nothing from YouTube until play is pressed', async () => {
    fetchStorefront.mockResolvedValue({ videoId: 'abc123', images: [], related: [] });
    show();
    const play = await screen.findByRole('button', { name: 'Play the product demo' });
    expect(document.querySelector('iframe')).toBeNull();
    await userEvent.click(play);
    expect(document.querySelector('iframe')?.getAttribute('src')).toContain('youtube-nocookie.com/embed/abc123');
  });
});

describe('an expired pack', () => {
  it('is told plainly, in place of the result', async () => {
    fetchStorefront.mockResolvedValue({ videoId: 'abc123', images: [], related: [] });
    show(result('2025-09-01'));
    expect(await screen.findByRole('heading', { name: "Don't use this product" })).toBeInTheDocument();
    expect(screen.getByText(/This pack expired in Sep 2025/)).toBeInTheDocument();
    expect(screen.getByText(/tell the shop you bought it from/)).toBeInTheDocument();
  });

  it('silences the offer and the brand blocks', async () => {
    fetchStorefront.mockResolvedValue({ videoId: 'abc123', images: [], related: [], storeUrl: 'https://example.com' });
    show(result('2025-09-01'));
    await screen.findByRole('heading', { name: "Don't use this product" });
    expect(screen.queryByText('10% off your next order')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play the product demo' })).toBeNull();
  });

  it('warns quietly when the date is near', async () => {
    fetchStorefront.mockResolvedValue(null);
    // A fixed clock: expiry is read at local 23:59:59 while the date here is built in UTC,
    // so a real clock makes the day count 9 or 10 depending on the hour.
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 9, 21, 12, 0, 0));
    const soon = new Date(2026, 9, 31, 12, 0, 0).toLocaleDateString('en-CA');
    show(result(soon));
    expect(await screen.findByText(/this pack expires in 10 days/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Registered' })).toBeInTheDocument();
  });
});

describe('expiryState', () => {
  const now = new Date('2026-10-02T12:00:00');
  it('reads the date on the pack', () => {
    expect(expiryState('2027-01-01', now)).toEqual({ state: 'ok' });
    expect(expiryState('2026-10-20', now)).toEqual({ state: 'soon', days: 18 });
    expect(expiryState('2025-10-02', now)).toEqual({ state: 'expired', months: 12 });
    expect(expiryState(undefined, now)).toEqual({ state: 'ok' });
  });
});
