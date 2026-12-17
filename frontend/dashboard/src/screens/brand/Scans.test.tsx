import { render, screen, within } from '@testing-library/react';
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
