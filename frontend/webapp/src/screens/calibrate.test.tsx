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
    expect(screen.queryByText('What is this label?')).toBeNull();
    const posted = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    expect(String(posted![0])).toContain('/api/calibration/check');
  });

  it('keeps how a bench photo was taken, and drops a refused photo so it cannot be stored twice', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({ detail: "Couldn't read the SecureCode. Kept as a bench photo." }), { status: 422 })
        : new Response(JSON.stringify(summary), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)');
    localStorage.setItem('truescan.calibrationPasscode', 'code-123');
    show();
    await screen.findByText('Where calibration stands');
    await userEvent.upload(screen.getByLabelText<HTMLInputElement>('Photo of the label'), new File(['p'], 'l.jpg', { type: 'image/jpeg' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Original' }));

    expect(await screen.findByText(/Kept as a bench photo/)).toBeInTheDocument();
    expect(screen.queryByText('What is this label?')).toBeNull();
    const posts = fetchMock.mock.calls.filter((c) => c[1]?.method === 'POST');
    expect(posts).toHaveLength(1);
    const form = posts[0]![1]!.body as FormData;
    expect(form.get('capture')).toBe('path=app');
    expect(form.get('phone')).toBe('iPhone');
    vi.restoreAllMocks();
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

  it('asks what the label is after a photo, and sends the kind, phone and light', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) =>
      init?.method === 'POST'
        ? new Response(JSON.stringify({
            scan: { id: 2, truth: 'counterfeit', truth_type: 'copy_bw', engine_verdict: 'AUTHENTIC', calibrated_verdict: 'COUNTERFEIT', confidence: 0.7, serial: 'SN-2', created_at: '2026-09-27T11:00:00' },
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
    expect(await screen.findByText('What is this label?')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Phone'), 'Test phone');
    await userEvent.type(screen.getByLabelText('Light'), 'daylight');
    await userEvent.click(screen.getByRole('button', { name: 'Black-and-white copy' }));

    expect(await screen.findByText(/you said black-and-white copy/i)).toBeInTheDocument();
    const posted = fetchMock.mock.calls.find((c) => c[1]?.method === 'POST');
    const form = posted![1]!.body as FormData;
    expect(form.get('truth')).toBe('copy_bw');
    expect(form.get('phone')).toBe('Test phone');
    expect(form.get('light')).toBe('daylight');
  });

  it('shows the bench so far, per kind of label', async () => {
    const bench = {
      total: 3,
      by_truth: {
        original: { photos: 2, labels: 1, phones: [], kinds: { pass: 2 }, reasons: {},
          measures: { score: { n: 2, min: 0.82, median: 0.9, max: 0.9 }, pattern_blur_blocks: null } },
        copy_bw: { photos: 1, labels: 1, phones: [], kinds: { label: 1 }, reasons: { colours_missing: 1 }, measures: {} },
      },
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      new Response(JSON.stringify(String(input).includes('/api/calibration/bench') ? bench : summary), { status: 200 }),
    ));
    localStorage.setItem('truescan.calibrationPasscode', 'code-123');
    show();
    expect(await screen.findByText(/Bench so far · 3 photos/)).toBeInTheDocument();
    expect(screen.getByText(/score 0.9 \(0.82–0.9\)/)).toBeInTheDocument();
    expect(screen.getByText('colours missing 1')).toBeInTheDocument();
  });
});
