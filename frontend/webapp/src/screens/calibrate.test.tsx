import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi, afterEach } from 'vitest';
import { Calibrate } from './Calibrate';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

vi.mock('../lib/preparePhoto', () => ({ preparePhoto: async (blob: Blob) => blob }));

const summary = {
  model: { kind: 'threshold', ready: true, samples: 12, originals: 6, counterfeits: 6, needs: 0,
           engine_accuracy: 0.5, calibrated_accuracy: 1, threshold: 0.78 },
  total: 12,
  scans: [{ id: 1, truth: 'original', engine_verdict: 'AUTHENTIC', calibrated_verdict: 'AUTHENTIC', confidence: 0.86, serial: 'SN-1', created_at: '2026-09-27T10:00:00' }],
};

function show() {
  return render(
    <MemoryRouter>
      <Calibrate />
    </MemoryRouter>,
  );
}

describe('Calibration screen', () => {
  it('asks for the passcode before showing anything', () => {
    vi.stubGlobal('fetch', vi.fn());
    show();
    expect(screen.getByLabelText('Calibration passcode')).toHaveValue('');
    expect(screen.queryByText('Where calibration stands')).toBeNull();
  });

  it('keeps a wrong passcode out, with a reason', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Wrong calibration passcode.' }), { status: 401 })));
    show();
    await userEvent.type(screen.getByLabelText('Calibration passcode'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Open calibration' }));
    expect(await screen.findByText('Wrong calibration passcode.')).toBeInTheDocument();
    expect(screen.queryByText('Where calibration stands')).toBeNull();
    expect(localStorage.getItem('truescan.calibrationPasscode')).toBeNull();
  });

  it('shows both accuracies once unlocked', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(summary), { status: 200 })));
    show();
    await userEvent.type(screen.getByLabelText('Calibration passcode'), 'code-123');
    await userEvent.click(screen.getByRole('button', { name: 'Open calibration' }));
    expect(await screen.findByText('Where calibration stands')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('100%')).toBeInTheDocument();
  });

  it('checks a label against the calibration without teaching it', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({
            engine: { verdict: 'AUTHENTIC', confidence: 0.71 },
            calibrated: { verdict: 'COUNTERFEIT', score: 0.71, using: 'threshold' },
            serial: 'SN-9',
            model: summary.model,
          }), { status: 200 })
        : new Response(JSON.stringify(summary), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('truescan.calibrationPasscode', 'code-123');
    show();
    await screen.findByText('Where calibration stands');
    await userEvent.click(screen.getByRole('button', { name: 'Test' }));

    await userEvent.upload(screen.getByLabelText<HTMLInputElement>('Photo of the label'), new File(['p'], 'l.jpg', { type: 'image/jpeg' }));
    expect(await screen.findByText('Test scan')).toBeInTheDocument();
    expect(screen.queryByText('Is this an original or a counterfeit?')).toBeNull();
    const posted = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(String(posted![0])).toContain('/api/calibration/check');
  });

  it('recalibrates on request', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ model: summary.model }), { status: 200 })
        : new Response(JSON.stringify(summary), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('truescan.calibrationPasscode', 'code-123');
    show();
    await screen.findByText('Where calibration stands');
    // Refitting is behind the fold on purpose: it cannot be reached by a stray tap.
    expect(screen.queryByRole('button', { name: 'Calibrate from these scans' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Where calibration stands/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Calibrate from these scans' }));
    const posted = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(String(posted![0])).toContain('/api/calibration/fit');
  });

  it('asks original or counterfeit after a photo, and sends the answer', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({
            scan: { id: 2, truth: 'counterfeit', engine_verdict: 'AUTHENTIC', calibrated_verdict: 'COUNTERFEIT', confidence: 0.7, serial: 'SN-2', created_at: '2026-09-27T11:00:00' },
            engine: { verdict: 'AUTHENTIC', confidence: 0.7, correct: false },
            calibrated: { verdict: 'COUNTERFEIT', score: 0.7, using: 'threshold', correct: true },
            model: summary.model,
          }), { status: 200 })
        : new Response(JSON.stringify(summary), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('truescan.calibrationPasscode', 'code-123');
    show();
    await screen.findByText('Where calibration stands');

    const file = new File(['photo'], 'label.jpg', { type: 'image/jpeg' });
    await userEvent.upload(screen.getByLabelText<HTMLInputElement>('Photo of the label'), file);
    expect(await screen.findByText('Is this an original or a counterfeit?')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Counterfeit' }));

    expect(await screen.findByText(/you said counterfeit/i)).toBeInTheDocument();
    const posted = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    expect((posted![1]!.body as FormData).get('truth')).toBe('counterfeit');
  });
});
