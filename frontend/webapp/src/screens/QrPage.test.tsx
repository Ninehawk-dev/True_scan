import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearQrLink, linkedQrToken } from '../lib/qrLink';
import { renderApp } from '../test/renderApp';
import type { Recall } from '../services/recallService';
import type { QrResult } from '../services/qrService';

const checkQr = vi.fn<(token: string, location?: { status: string }) => Promise<QrResult>>();
const lookupRecall = vi.fn<(code: string) => Promise<Recall | null>>();

vi.mock('../services/qrService', () => ({ checkQr: (token: string, location?: { status: string }) => checkQr(token, location) }));
vi.mock('../services/recallService', () => ({ lookupRecall: (code: string) => lookupRecall(code) }));

const REGISTERED: QrResult = {
  state: 'registered',
  serial: 'AC0001',
  brandName: 'Acme',
  firstCheck: true,
  timesChecked: 1,
  product: { name: 'Face Serum', brand: 'Acme', volume: '30 ml', batchNo: 'B-2', mfgDate: '2026-09-01', expiryDate: '2028-09-01', origin: 'India' },
};

beforeEach(() => {
  clearQrLink();
  checkQr.mockReset();
  lookupRecall.mockReset();
  lookupRecall.mockResolvedValue(null);
});

describe('the page behind a printed QR', () => {
  it('shows the label facts, says a QR alone is not proof, and offers the camera check', async () => {
    checkQr.mockResolvedValue(REGISTERED);
    const { router } = renderApp('/q/ABCDEFGHIJKLMNOPQRST');

    expect(await screen.findByRole('heading', { name: 'This label is registered' })).toBeInTheDocument();
    expect(screen.getByText('Face Serum')).toBeInTheDocument();
    expect(screen.getByText('B-2')).toBeInTheDocument();
    expect(screen.getByText('Nobody had checked this label before you.')).toBeInTheDocument();
    expect(screen.getByText(/does not prove the pack is original/)).toBeInTheDocument();
    expect(checkQr).toHaveBeenCalledTimes(1);
    expect(checkQr.mock.calls[0]?.[0]).toBe('ABCDEFGHIJKLMNOPQRST');
    // no GPS in this test browser: the check still goes ahead and says why there is no position
    expect(checkQr.mock.calls[0]?.[1]?.status).toBe('unavailable');

    // The camera check is the next step, placed before the product details.
    const check = screen.getByRole('button', { name: 'Check the SecureCode with your camera' });
    expect(check.compareDocumentPosition(screen.getByText('Face Serum')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(linkedQrToken()).toBeUndefined();
    await userEvent.click(check);
    expect(router.state.location.pathname).toBe('/scan');
    // The scan that follows carries this QR's token, so the server can check both name one label.
    expect(linkedQrToken()).toBe('ABCDEFGHIJKLMNOPQRST');
  });

  it('does not link a scan to a QR that names no label', async () => {
    checkQr.mockResolvedValue({ state: 'not_registered' });
    const { router } = renderApp('/q/AAAAAAAAAAAAAAAAAAAA');
    await userEvent.click(await screen.findByRole('button', { name: 'Check the SecureCode with your camera' }));
    expect(router.state.location.pathname).toBe('/scan');
    expect(linkedQrToken()).toBeUndefined();
  });

  it('warns about a label that has been checked many times', async () => {
    checkQr.mockResolvedValue({ ...REGISTERED, firstCheck: false, timesChecked: 7 });
    renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByText(/checked 7 times/)).toBeInTheDocument();
    expect(screen.getByText(/be careful with it/)).toBeInTheDocument();
  });

  it('does not recognise a label that was never issued, and offers a report', async () => {
    checkQr.mockResolvedValue({ state: 'not_registered' });
    renderApp('/q/AAAAAAAAAAAAAAAAAAAA');
    expect(await screen.findByRole('heading', { name: "We don't recognise this label" })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Report this product' })).toBeInTheDocument();
    expect(screen.queryByText('Face Serum')).not.toBeInTheDocument();
  });

  it('tells a withdrawn label apart from a normal one', async () => {
    checkQr.mockResolvedValue({ ...REGISTERED, state: 'withdrawn' });
    renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByRole('heading', { name: "Don't trust this label" })).toBeInTheDocument();
  });

  it('says a label the brand has not confirmed is not active, and reports it with its code', async () => {
    checkQr.mockResolvedValue({ ...REGISTERED, state: 'not_active' });
    const { router } = renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByRole('heading', { name: 'This label is not active yet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Report this product' }));
    expect(router.state.location.pathname + router.state.location.search).toBe('/report?code=AC0001');
  });

  it('warns about an expired pack', async () => {
    checkQr.mockResolvedValue({ ...REGISTERED, product: { ...REGISTERED.product!, expiryDate: '2026-01-31' } });
    renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByRole('region', { name: 'Expiry warning' })).toHaveTextContent("Don't use this product");
    expect(screen.getByRole('button', { name: 'Report this product' })).toBeInTheDocument();
  });

  it('shows a recall without vouching for the code', async () => {
    checkQr.mockResolvedValue(REGISTERED);
    lookupRecall.mockResolvedValue({
      id: 1, severity: 'safety', headline: "Don't use this product", verifiedLine: 'Acme has recalled this batch.',
      reason: 'Contamination found.', action: 'stop using it.', scopeLabel: 'Batch B-2', serial: 'AC0001', recalledOn: '2026-12-01',
      brandName: 'Acme', contactLabel: 'Contact Acme',
    });
    renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByRole('region', { name: 'Recall notice' })).toBeInTheDocument();
    expect(screen.getByText('Contamination found.')).toBeInTheDocument();
    expect(screen.queryByText(/genuine/i)).not.toBeInTheDocument();
    expect(lookupRecall).toHaveBeenCalledWith('AC0001');
  });

  it('offers a retry when the check fails', async () => {
    checkQr.mockRejectedValueOnce(new Error('Too many checks from this connection. Wait a minute and try again.'));
    checkQr.mockResolvedValueOnce(REGISTERED);
    renderApp('/q/ABCDEFGHIJKLMNOPQRST');
    expect(await screen.findByText(/Too many checks/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'This label is registered' })).toBeInTheDocument();
    expect(checkQr).toHaveBeenCalledTimes(2);
  });
});
