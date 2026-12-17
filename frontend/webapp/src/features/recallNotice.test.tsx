import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NightRegistered } from './night/NightRegistered';
import type { VerificationResult } from '../lib/types';

const lookupRecall = vi.fn();
vi.mock('../services/recallService', () => ({ lookupRecall: (code: string) => lookupRecall(code) }));
vi.mock('../services/storefrontService', () => ({ fetchStorefront: () => Promise.resolve(null) }));

afterEach(() => lookupRecall.mockReset());

const result: VerificationResult = {
  code: 'RC-0001',
  verdict: 'registered',
  state: 'registered',
  firstScan: true,
  scanCount: 1,
  flags: [],
  product: {
    id: '7', name: 'Cap Seal', brand: 'NINEHAWK', images: [], sellers: [], batchNo: 'B-2026-09',
    mfgDate: '2026-09-01', expiryDate: '2027-09-01', origin: 'India', description: 'Seal',
  },
  offer: { id: '3', brandName: 'NINEHAWK', headline: '10% off your next order' },
};

const recall = {
  id: 1, severity: 'safety' as const, headline: "Don't use this product",
  verifiedLine: 'NINEHAWK has recalled this batch.',
  reason: 'Some bottles in this batch may have a loose cap seal.',
  action: 'stop using it, keep the pack, and return it to where you bought it for a refund.',
  scopeLabel: 'batch B-2026-09', serial: 'RC-0001', recalledOn: '2026-09-29', brandName: 'NINEHAWK',
  contactLabel: 'Contact NINEHAWK', contactUrl: 'https://example.com/recall',
};

const show = () => render(<MemoryRouter><NightRegistered result={result} /></MemoryRouter>);

describe('a recalled batch', () => {
  it('leads with the recall, in the brand’s words, without vouching for the code', async () => {
    lookupRecall.mockResolvedValue(recall);
    show();
    expect(await screen.findByRole('heading', { name: "Don't use this product" })).toBeInTheDocument();
    expect(screen.getByText('NINEHAWK has recalled this batch.')).toBeInTheDocument();
    expect(screen.queryByText(/genuine/i)).toBeNull();
    expect(screen.getByText(/return it to where you bought it/)).toBeInTheDocument();
    expect(screen.getByText(/batch B-2026-09 · your pack RC-0001/)).toBeInTheDocument();
  });

  it('never shows an offer alongside a recall', async () => {
    lookupRecall.mockResolvedValue(recall);
    show();
    await screen.findByRole('heading', { name: "Don't use this product" });
    expect(screen.queryByText('10% off your next order')).toBeNull();
  });

  it('leaves an ordinary registered scan exactly as it was', async () => {
    lookupRecall.mockResolvedValue(null);
    show();
    expect(await screen.findByText('10% off your next order')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Registered' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Recall notice')).toBeNull();
  });

  it('says so when the recall check could not run, rather than staying quiet', async () => {
    lookupRecall.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText(/Couldn't check for safety notices/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
