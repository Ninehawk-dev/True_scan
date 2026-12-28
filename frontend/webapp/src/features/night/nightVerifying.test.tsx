import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_CODE, setPendingCapture } from '../../lib/captureStore';
import { NightVerifying } from './NightVerifying';

vi.mock('../../lib/location', async (original) => ({
  ...(await original<typeof import('../../lib/location')>()),
  locationForScan: () => new Promise(() => {}),
}));

const show = () =>
  render(
    <MemoryRouter initialEntries={[`/verify/${PHOTO_CODE}`]}>
      <Routes>
        <Route path="/verify/:code" element={<NightVerifying />} />
        <Route path="/scan" element={<p>camera</p>} />
      </Routes>
    </MemoryRouter>,
  );

afterEach(() => {
  vi.useRealTimers();
  document.documentElement.removeAttribute('data-night');
});

describe('the wait, in the demo', () => {
  it('sets the shared mark scanning, so the result can finish the same motion', async () => {
    setPendingCapture(new Blob(['x'], { type: 'image/jpeg' }));
    show();
    await waitFor(() => expect(document.querySelector('.night-mark')).not.toBeNull());
    const mark = document.querySelector('.night-mark') as HTMLElement;
    expect(mark.dataset.phase).toBe('scan');
    expect(mark.querySelector('.night-mark-word')?.textContent).toBe('Checking this code');
    // The ring belongs to the verdict, not to the wait: only the pattern shows here.
    expect(mark.querySelectorAll('.dot').length).toBeGreaterThan(0);
  });

  it('offers another photo once the wait runs long, without giving up on the one in flight', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setPendingCapture(new Blob(['x'], { type: 'image/jpeg' }));
    show();
    expect(screen.queryByRole('button', { name: 'Take another photo' })).toBeNull();
    await vi.advanceTimersByTimeAsync(10_500);
    // Said once on the mark, which is aria-hidden, and once for screen readers.
    expect(document.querySelector('.night-mark-word')?.textContent).toBe('Taking longer than usual');
    expect(screen.getByRole('button', { name: 'Take another photo' })).toBeInTheDocument();
  });

  it('sends a reloaded photo route back to the camera', async () => {
    show(); // nothing pending: the photo only ever lived in memory
    expect(await screen.findByText('camera')).toBeInTheDocument();
  });
});
