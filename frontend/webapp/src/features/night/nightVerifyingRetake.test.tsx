import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_CODE, setPendingCapture } from '../../lib/captureStore';
import { RetakeError } from '../../lib/retakes';
import { VerificationServiceProvider } from '../../services/VerificationServiceProvider';
import { verificationService, type VerificationService } from '../../services/verificationService';
import { NightVerifying } from './NightVerifying';

vi.mock('../../lib/location', async (original) => ({
  ...(await original<typeof import('../../lib/location')>()),
  locationForScan: () => Promise.resolve(undefined),
}));

function show(verifyImage: VerificationService['verifyImage']) {
  const service: VerificationService = { ...verificationService, verifyImage };
  setPendingCapture(new Blob(['x'], { type: 'image/jpeg' }));
  return render(
    <VerificationServiceProvider service={service}>
      <MemoryRouter initialEntries={[`/verify/${PHOTO_CODE}`]}>
        <Routes>
          <Route path="/verify/:code" element={<NightVerifying />} />
          <Route path="/scan" element={<p>camera</p>} />
        </Routes>
      </MemoryRouter>
    </VerificationServiceProvider>,
  );
}

afterEach(() => {
  document.documentElement.removeAttribute('data-night');
});

describe('when a photo could not be checked', () => {
  // 28 Dec: re-sending the photo the server had just sent back counted as "the doubt repeated",
  // and one photo of an original ended as "Copy suspected".
  it('never offers to send the same photo again after the server asked for another one', async () => {
    const verifyImage = vi.fn().mockRejectedValue(new RetakeError('Take one more photo.', { reason: 'colours_unreadable' }));
    show(verifyImage);
    expect(await screen.findByText('Take one more photo.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take another photo' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try this photo again' })).toBeNull();
  });

  it('offers the same photo again when it never got an answer', async () => {
    const verifyImage = vi.fn().mockRejectedValue(new Error("Couldn't reach the verification service."));
    show(verifyImage);
    expect(await screen.findByText("Couldn't reach the verification service.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try this photo again' })).toBeInTheDocument();
  });
});
