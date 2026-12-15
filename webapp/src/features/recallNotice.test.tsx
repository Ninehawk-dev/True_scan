import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GenuineResult } from './GenuineResult';
import type { VerificationResult } from '../lib/types';

const lookupRecall = vi.fn();
vi.mock('../services/recallService', () => ({ lookupRecall: (code: string) => lookupRecall(code) }));

afterEach(() => lookupRecall.mockReset());

const result: VerificationResult = {
  code: 'RC-0001',
  verdict: 'authentic',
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
  verifiedLine: 'The code is genuine — but NINEHAWK has recalled this batch.',
  reason: 'Some bottles in this batch may have a loose cap seal.',
  action: 'stop using it, keep the pack, and return it to where you bought it for a refund.',
  scopeLabel: 'batch B-2026-09', serial: 'RC-0001', recalledOn: '2026-09-29', brandName: 'NINEHAWK',
  contactLabel: 'Contact NINEHAWK', contactUrl: 'https://example.com/recall',
};

const show = () => render(<MemoryRouter><GenuineResult result={result} /></MemoryRouter>);

describe('a recalled batch', () => {
  it('leads with the recall, while still saying the code is genuine', async () => {
    lookupRecall.mockResolvedValue(recall);
    show();
    expect(await screen.findByRole('heading', { name: "Don't use this product" })).toBeInTheDocument();
    expect(screen.getByText('✓ The code is genuine')).toBeInTheDocument();
    expect(screen.getByText(/return it to where you bought it/)).toBeInTheDocument();
    expect(screen.getByText(/batch B-2026-09 · your pack RC-0001/)).toBeInTheDocument();
  });

  it('never shows an offer alongside a recall', async () => {
    lookupRecall.mockResolvedValue(recall);
    show();
    await screen.findByRole('heading', { name: "Don't use this product" });
    expect(screen.queryByText('10% off your next order')).toBeNull();
  });

  it('leaves an ordinary genuine scan exactly as it was', async () => {
    lookupRecall.mockResolvedValue(null);
    show();
    expect(await screen.findByText('10% off your next order')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Genuine product/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Recall notice')).toBeNull();
  });

  it('says so when the recall check could not run, rather than staying quiet', async () => {
    lookupRecall.mockRejectedValue(new Error('offline'));
    show();
    expect(await screen.findByText(/Couldn't check for safety notices/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});
