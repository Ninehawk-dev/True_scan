import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account } from '../../lib/types';

const admin: Account = { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' };

function engine(routes: Record<string, unknown>) {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://engine.test');
      const key = `${init.method ?? 'GET'} ${url.pathname}`;
      if (!(key in routes)) return new Response(JSON.stringify({ detail: `No mock for ${key}` }), { status: 404 });
      return new Response(JSON.stringify(routes[key]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Scans: label page checks', () => {
  it('lists the people who opened the printed QR address apart from the camera scans', async () => {
    engine({
      'GET /api/auth/me': admin,
      'GET /api/brand/scans': { total: 0, scans: [] },
      'GET /api/brand/qr-checks': {
        total: 2,
        checks: [
          { id: 2, created_at: '2026-12-16T10:00:00', state: 'withdrawn', serial: 'FS-00002', product: 'Face Serum', location: null, location_status: 'declined' },
          { id: 1, created_at: '2026-12-16T09:00:00', state: 'registered', serial: 'FS-00001', product: 'Face Serum', location: { lat: 22.719568, lng: 75.857727, accuracy_m: 9 }, location_status: 'shared' },
        ],
      },
    });
    render(
      <MemoryRouter initialEntries={['/brand/scans']}>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </MemoryRouter>,
    );

    const panel = await screen.findByRole('region', { name: 'Label page checks (2)' });
    expect(within(panel).getByText('FS-00002')).toBeInTheDocument();
    expect(within(panel).getByText('Withdrawn')).toBeInTheDocument();
    expect(within(panel).getByText('Registered')).toBeInTheDocument();
    expect(within(panel).getByText('Shopper said no')).toBeInTheDocument();
    expect(screen.getByText(/not counted in the results above/)).toBeInTheDocument();
  });
});

describe('Scans: one scan', () => {
  it('opens a scan, goes to the next one, and closes it again', async () => {
    const scan = (id: number) => ({
      id, created_at: '2026-12-16T10:00:00', pattern_id: id, serial: `FS-0000${id}`, product: 'Face Serum', verdict: 'AUTHENTIC', confidence: 0.9,
      location: null, location_status: 'declined', scores: { moire: 1, color: 1, correlation: 1, gradient: 1 }, photo_url: null, retake_requested: false, label_status: 'active',
    });
    engine({
      'GET /api/auth/me': admin,
      'GET /api/brand/scans': { total: 2, scans: [scan(1), scan(2)] },
      'GET /api/brand/scans/1': scan(1),
      'GET /api/brand/scans/2': scan(2),
      'GET /api/brand/qr-checks': { total: 0, checks: [] },
    });
    render(
      <MemoryRouter initialEntries={['/brand/scans?scan=1']}>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByRole('heading', { name: 'Scan #1' })).toBeInTheDocument();
    await userEvent.click((await screen.findByText('FS-00002')).closest('tr') as HTMLElement);
    const card = await screen.findByRole('region', { name: 'Scan #2' });
    await userEvent.click(within(card).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Scan #2' })).not.toBeInTheDocument());
    expect(screen.getByText('FS-00002')).toBeInTheDocument();
  });
});
