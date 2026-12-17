import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account } from '../../lib/types';

const admin: Account = { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' };

const product = { name: 'Face Serum', brand: 'Aurelia', batch_no: 'B1', mfg_date: '2026-12-01', expiry_date: '2028-12-01', origin: 'India', description: 'x' };

function job(vendorId: number | null) {
  return {
    id: 7, brand_id: 2, name: 'Run 7', config_id: 4, config_name: 'Pack', quantity: 12, per_file: 12, product,
    vendor_id: vendorId, vendor_name: vendorId ? 'PrintCo' : null, press_id: null, press_name: null, legacy: false, due_on: null,
    status: vendorId ? 'offered' : 'draft', created_at: '2026-12-16T09:00:00', created_by: 'boss',
    files: [{ index: 0, from_serial: 'FS0001', to_serial: 'FS0012', units: 12 }], downloads: [], declarations: [],
    counts: { assigned: 12, pending: 12, printed_ok: 0, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0 },
    first_serial: 'FS0001', last_serial: 'FS0012',
  };
}

function engine(routes: Record<string, unknown>, calls: string[] = []) {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      const url = new URL(input, 'http://engine.test');
      const key = `${init.method ?? 'GET'} ${url.pathname}`;
      calls.push(`${key} ${typeof init.body === 'string' ? init.body : ''}`.trim());
      if (!(key in routes)) return new Response(JSON.stringify({ detail: `No mock for ${key}` }), { status: 404 });
      return new Response(JSON.stringify(routes[key]), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }),
  );
}

function open() {
  render(
    <MemoryRouter initialEntries={['/brand/bulk/jobs/7']}>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Brand print job: declaring your own labels', () => {
  it('lets a brand that prints its own labels declare them all printed OK in two clicks', async () => {
    const calls: string[] = [];
    engine(
      {
        'GET /api/auth/me': admin,
        'GET /api/brand/print-jobs/7': job(null),
        'POST /api/brand/print-jobs/7/declarations': { counts: { assigned: 12, pending: 0, printed_ok: 12, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0 } },
      },
      calls,
    );
    open();

    fireEvent.click(await screen.findByRole('button', { name: 'Everything printed OK' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, all 12 printed OK' }));

    await waitFor(() => expect(calls.some((c) => c.startsWith('POST /api/brand/print-jobs/7/declarations'))).toBe(true));
    const posted = calls.find((c) => c.startsWith('POST /api/brand/print-jobs/7/declarations')) ?? '';
    expect(posted).toContain('"outcome":"printed_ok"');
    expect(posted).toContain('"from_serial":"FS0001"');
    expect(posted).toContain('"to_serial":"FS0012"');
  });

  it('leaves declaring to the vendor when the job was given to one', async () => {
    engine({ 'GET /api/auth/me': admin, 'GET /api/brand/print-jobs/7': job(5) });
    open();

    expect(await screen.findByRole('heading', { name: 'Run 7' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Everything printed OK' })).not.toBeInTheDocument();
  });
});
