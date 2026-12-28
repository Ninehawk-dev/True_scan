import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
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

    expect(await screen.findByRole('heading', { name: 'One more photo, please' })).toBeInTheDocument();
    expect(screen.getByText(/glare on the label/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Take another photo' }));
    expect(router.state.location.pathname).toBe('/scan');
    // What to change is still there where the next photo is taken.
    expect(await screen.findByText(/glare on the label/)).toBeInTheDocument();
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

  it('sends a result this phone does not hold back to the camera', async () => {
    const { router } = renderApp('/result/SN-9', engineService(REGISTERED));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/scan'));
  });

  it('sends a reloaded /verify/photo back to the camera', async () => {
    const { router } = renderApp('/verify/photo', engineService(REGISTERED));
    await vi.waitFor(() => expect(router.state.location.pathname).toBe('/scan'));
  });
});
