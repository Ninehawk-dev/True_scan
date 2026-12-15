import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account } from '../../lib/types';

type Handler = (url: URL, init: RequestInit) => unknown;

function mockEngine(routes: Record<string, Handler | unknown>) {
  const fetchMock = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://engine.test');
    const key = `${init.method ?? 'GET'} ${url.pathname}`;
    if (!(key in routes)) return new Response(JSON.stringify({ detail: `No mock for ${key}` }), { status: 404 });
    const route = routes[key];
    const body = typeof route === 'function' ? (route as Handler)(url, init) : route;
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const admin: Account = { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' };

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
}

const lastRun = {
  product: {
    name: 'Face Serum', brand: 'Aurelia', volume: '30 ml', batch_no: 'B1', mfg_date: '2026-01-01', expiry_date: '2028-01-01',
    mrp: null, origin: 'India', description: 'Brightening serum', fssai_license: null,
  },
  config_id: null, config_name: null, serial_prefix: 'FS-', serial_digits: 5, serial_start: 43, per_file: 100, quantity: 200,
  vendor_id: null, vendor_name: null, shelf_days: 730,
};

function engine(extra: Record<string, Handler | unknown> = {}) {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  return mockEngine({
    'GET /api/auth/me': admin,
    'GET /api/brand/artwork': [],
    'GET /api/brand/vendors': [],
    'GET /api/brand/run-defaults': (url: URL) => ({
      products: [{ name: 'Face Serum', jobs: 2, last_batch: 'B1', last_job_id: 7 }],
      defaults: url.searchParams.get('product') ? lastRun : null,
      next_serial_start: 1,
    }),
    ...extra,
  });
}

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('New label run', () => {
  it('starts a repeat run at the batch, with the product, quantity and serials carried over', async () => {
    engine();
    renderAt('/brand/bulk/new?product=Face%20Serum');

    expect(await screen.findByRole('heading', { name: /2\. This batch/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Batch number (required)')).toHaveValue('');
    expect(screen.getByLabelText('How many labels?')).toHaveValue(200);
    expect(screen.getByText('FS-00043 → FS-00242')).toBeInTheDocument();

    // The expiry follows the manufactured date by the last batch's shelf life.
    fireEvent.change(screen.getByLabelText('Manufactured (required)'), { target: { value: '2026-03-01' } });
    expect(screen.getByLabelText('Expiry (required)')).toHaveValue('2028-02-29');
  });

  it('says which detail is missing, next to its field', async () => {
    engine({ 'GET /api/brand/run-defaults': { products: [], defaults: null, next_serial_start: 1 } });
    renderAt('/brand/bulk/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Next: batch' }));

    expect(await screen.findByText('Enter the product name.')).toBeInTheDocument();
    expect(screen.getByText('Enter the description.')).toBeInTheDocument();
    expect(screen.queryByText(/Fill in every product detail/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Product name (required)')).toHaveAttribute('aria-invalid', 'true');
  });

  it("shows the server's problems for the serial numbers and offers the next free number", async () => {
    const check = vi.fn((): unknown => ({
      ok: false,
      problems: [{ field: 'serial_start', message: '3 of these serials already exist, e.g. FS-00043. Choose another range.' }],
      warnings: [],
      next_serial_start: 60,
    }));
    engine({ 'POST /api/brand/print-jobs/check': check });
    renderAt('/brand/bulk/new?product=Face%20Serum');
    const user = userEvent.setup();

    await screen.findByRole('heading', { name: /2\. This batch/ });
    await user.type(screen.getByLabelText('Batch number (required)'), 'B2');
    fireEvent.change(screen.getByLabelText('Manufactured (required)'), { target: { value: '2026-03-01' } });
    await user.click(screen.getByRole('button', { name: 'Next: artwork and print' }));

    expect(await screen.findByText(/3 of these serials already exist/)).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: /2\. This batch/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start at 60 instead' }));
    expect(screen.getByLabelText('First number')).toHaveValue(60);
    await waitFor(() => expect(screen.queryByText(/3 of these serials already exist/)).not.toBeInTheDocument());
  });
});
