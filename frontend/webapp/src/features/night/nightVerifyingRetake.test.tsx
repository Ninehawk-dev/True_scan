import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_CODE, setPendingCapture } from '../../lib/captureStore';
import { lastRetake, RetakeError } from '../../lib/retakes';
import { VerificationServiceProvider } from '../../services/VerificationServiceProvider';
import { verificationService, type VerificationService } from '../../services/verificationService';
import { NightVerifying } from './NightVerifying';

vi.mock('../../lib/location', async (original) => ({
  ...(await original<typeof import('../../lib/location')>()),
  locationForScan: () => Promise.resolve(undefined),
}));

const mode = vi.hoisted(() => ({ value: 'live' as 'live' | 'camera' }));
vi.mock('../../lib/capturePath', async (original) => ({
  ...(await original<typeof import('../../lib/capturePath')>()),
  captureMode: () => mode.value,
}));

function show(verifyImage: VerificationService['verifyImage'], from: 'camera' | 'upload' = 'camera') {
  const service: VerificationService = { ...verificationService, verifyImage };
  setPendingCapture(new Blob(['x'], { type: 'image/jpeg' }), from);
  return render(
    <VerificationServiceProvider service={service}>
      <MemoryRouter initialEntries={[`/verify/${PHOTO_CODE}`]}>
        <Routes>
          <Route path="/verify/:code" element={<NightVerifying />} />
          <Route path="/scan" element={<p>camera</p>} />
          <Route path="/scan/manual" element={<p>upload page</p>} />
        </Routes>
      </MemoryRouter>
    </VerificationServiceProvider>,
  );
}

afterEach(() => {
  mode.value = 'live';
  document.documentElement.removeAttribute('data-night');
});

describe('when a photo could not be checked', () => {
  // 28 Dec: re-sending the photo the server had just sent back counted as "the doubt repeated",
  // and one photo of an original ended as "Copy suspected".
  it('never offers to send the same photo again after the server asked for another one', async () => {
    const verifyImage = vi.fn().mockRejectedValue(new RetakeError('Take one more photo.', { reason: 'colours_unreadable' }));
    show(verifyImage);
    expect(await screen.findByText(/Take one more photo\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take another photo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try this photo again' })).toBeNull();
  });

  // The live scanner takes the next photo by itself a moment after it opens. Advice about the light needs
  // the shopper to move first, so it waits for a tap; otherwise the same bad light is photographed again.
  it.each(['photo_dark', 'photo_glare', 'colours_missing', 'colours_unreadable', 'print_mismatch', 'print_pale'] as const)(
    'keeps the advice on its own page before the live scanner: %s',
    async (reason) => {
      show(vi.fn().mockRejectedValue(new RetakeError('Change the light.', { reason })));
      expect(await screen.findByRole('button', { name: 'Take another photo' })).toBeInTheDocument();
      expect(screen.queryByText('camera')).toBeNull();
    },
  );

  it.each(['photo_far', 'photo_soft', 'photo_video', 'label_not_found', 'grids_unclear'] as const)(
    'goes straight back to the live scanner, which repeats the advice: %s',
    async (reason) => {
      show(vi.fn().mockRejectedValue(new RetakeError('Move closer.', { reason })));
      expect(await screen.findByText('camera')).toBeInTheDocument();
      expect(lastRetake()?.advice).toBe('Move closer.');
    },
  );

  it("goes straight back where the phone's own camera waits for a tap anyway", async () => {
    mode.value = 'camera';
    show(vi.fn().mockRejectedValue(new RetakeError('Find better light.', { reason: 'photo_dark' })));
    expect(await screen.findByText('camera')).toBeInTheDocument();
  });

  it('sends someone who uploaded back to the upload page', async () => {
    show(vi.fn().mockRejectedValue(new RetakeError('Find better light.', { reason: 'photo_dark' })), 'upload');
    expect(await screen.findByText('upload page')).toBeInTheDocument();
  });

  it('offers the same photo again when it never got an answer', async () => {
    const verifyImage = vi.fn().mockRejectedValue(new Error("Couldn't reach the verification service."));
    show(verifyImage);
    expect(await screen.findByText("Couldn't reach the verification service.")).toBeInTheDocument();
    expect(screen.getByText('Your photo is still here.')).toBeInTheDocument();
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Try this photo again', 'Take another photo']);
  });
});
