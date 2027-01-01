import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { lastRetake, noteRetake } from '../lib/retakes';
import { createEngineVerificationService } from '../services/engineVerificationService';
import { memoryHistory } from '../test/memoryHistory';
import { renderApp } from '../test/renderApp';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function engineService(verifyBody: unknown, status = 200) {
  const fetchImpl = vi.fn(() => Promise.resolve(json(verifyBody, status)));
  return createEngineVerificationService({ baseUrl: 'https://engine.test', history: memoryHistory(), fetchImpl });
}

const REGISTERED = {
  id: 1,
  pattern_id: 4,
  pattern_serial: 'SN-4',
  verdict: 'AUTHENTIC',
  state: 'registered',
  scan_count: 1,
  retake_requested: false,
  product: {
    name: 'Real Serum',
    brand: 'Real Brand',
    batch_no: 'B-1',
    mfg_date: '2026-09-01',
    expiry_date: '2027-09-01',
    origin: 'Pune, IN',
    description: 'From the engine.',
  },
};

describe('photo mode (engine-backed)', () => {
  it('uploads a photo of the SecureCode and shows the real product', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/scan/manual', engineService(REGISTERED));

    expect(screen.getByRole('heading', { level: 1, name: 'Upload a photo' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Verification code')).toBeNull();
    await user.upload(screen.getByLabelText('Choose a photo'), new File(['jpeg'], 'label.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Registered' })).toBeInTheDocument();
    expect(screen.getByText('Real Serum')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/result/SN-4');
  });

  it('asks for a new photo when the engine wants a retake', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/scan/manual', engineService({ ...REGISTERED, retake_requested: true, retake_reasons: ['is_overexposed'] }));
    await user.upload(screen.getByLabelText('Choose a photo'), new File(['jpeg'], 'label.jpg', { type: 'image/jpeg' }));

    // Someone who uploads is asked for another upload, with what to change on top; never sent to the camera.
    expect(await screen.findByRole('alert')).toHaveTextContent(/glare on the label/);
    expect(router.state.location.pathname).toBe('/scan/manual');
    expect(screen.getByLabelText('Choose another photo')).toBeInTheDocument();
  });

  it('shows the answer for a photo that named no label, instead of trying to verify a code', async () => {
    const user = userEvent.setup();
    const unread = { id: 7, verdict: 'COUNTERFEIT', state: 'not_confirmed', reason: 'colours_unreadable', retake_requested: false };
    const { router } = renderApp('/scan/manual', engineService(unread));
    await user.upload(screen.getByLabelText('Choose a photo'), new File(['jpeg'], 'label.jpg', { type: 'image/jpeg' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Copy suspected' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/result/unread-7');
    expect(screen.queryByText("Couldn't verify right now")).toBeNull();
  });

  it('does not carry the advice of an unfinished scan to the next product', async () => {
    const user = userEvent.setup();
    const again = { ...REGISTERED, retake_requested: true, retake_reasons: [], reason: 'photo_glare', try: 1, max_tries: 3 };
    const { router } = renderApp('/scan/manual', engineService(again));
    await user.upload(screen.getByLabelText('Choose a photo'), new File(['jpeg'], 'label.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('Photo 2 of 3')).toBeInTheDocument();

    await act(() => router.navigate('/'));
    await user.click(screen.getByRole('link', { name: /Upload a photo/ }));
    expect(await screen.findByLabelText('Choose a photo')).toBeInTheDocument();
    expect(screen.queryByText('Photo 2 of 3')).toBeNull();
  });

  it('starts a new scan from the Scan tab too', async () => {
    const user = userEvent.setup();
    renderApp('/history', engineService(REGISTERED));
    noteRetake({ advice: 'There is glare on the label.', tryNo: 1, maxTries: 3 });
    await user.click(screen.getByRole('link', { name: 'Scan' }));
    expect(lastRetake()).toBeNull();
  });

  it('sends a result this phone does not hold back to the camera', async () => {
    const { router } = renderApp('/result/SN-9', engineService(REGISTERED));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/scan'));
  });

  it('sends a reloaded /verify/photo back to the camera', async () => {
    const { router } = renderApp('/verify/photo', engineService(REGISTERED));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/scan'));
  });
});
