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
    files: [{ index: 0, from_serial: 'FS0001', to_serial: 'FS0012', units: 12 }], declarations: [],
    downloads: vendorId ? [] : [{ file: 0, at: '2026-12-16T10:00:00', by: 'boss' }],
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

function open(path = '/brand/bulk/jobs/7') {
  render(
    <MemoryRouter initialEntries={[path]}>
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

    fireEvent.click(await screen.findByRole('button', { name: 'All 12 printed OK' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, 12 labels printed OK' }));

    await waitFor(() => expect(calls.some((c) => c.startsWith('POST /api/brand/print-jobs/7/declarations'))).toBe(true));
    const posted = calls.find((c) => c.startsWith('POST /api/brand/print-jobs/7/declarations')) ?? '';
    expect(posted).toContain('"outcome":"printed_ok"');
    expect(posted).toContain('"from_serial":"FS0001"');
    expect(posted).toContain('"to_serial":"FS0012"');
  });

  it('leaves declaring to the vendor when the job was given to one', async () => {
    engine({ 'GET /api/auth/me': admin, 'GET /api/brand/print-jobs/7': job(5) });
    open();

    expect(await screen.findByRole('heading', { name: /^Run 7/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'All 12 printed OK' })).not.toBeInTheDocument();
  });
});

describe('Brand print job: who prints it', () => {
  const fresh = { ...job(null), downloads: [] };
  const vendors = [{ id: 1, brand_id: 2, vendor_id: 5, vendor_name: 'PrintCo', status: 'active', created_at: '2026-12-01T10:00:00', jobs: 0, jobs_open: 0, presses: [{ name: 'Press 1', technology: 'offset' }] }];

  it('offers a job only when the button that names the vendor is pressed', async () => {
    const calls: string[] = [];
    engine({ 'GET /api/auth/me': admin, 'GET /api/brand/print-jobs/7': fresh, 'GET /api/brand/vendors': vendors, 'PATCH /api/brand/print-jobs/7': job(5) }, calls);
    open();

    fireEvent.click(await screen.findByRole('button', { name: 'Choose a vendor' }));
    fireEvent.change(await screen.findByRole('combobox', { name: /Printing vendor/ }), { target: { value: '5' } });
    expect(calls.some((c) => c.startsWith('PATCH'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Offer to PrintCo' }));
    await waitFor(() => expect(calls).toContain('PATCH /api/brand/print-jobs/7 {"vendor_id":5}'));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  });
});

describe('The artwork of one print job', () => {
  const art = {
    id: 4, brand_id: 2, name: 'Pack', filename: 'a.pdf', artwork_url: 'x', quiet_mm: 1, pages: [{ width_mm: 45, height_mm: 26, trim_box: false }],
    placement: { page: 0, x_mm: 3, y_mm: 6, size_mm: 7.5, rotation: 0, white_backing: true, qr: null },
    sheet: { enabled: false, paper: 'A4', orientation: 'portrait', margin_mm: 10, gutter_mm: 10, columns: null, rows: null, crop_marks: true }, papers: { A4: [210, 297] },
  };

  it('changes this job only, until the brand keeps the change for the next ones', async () => {
    const calls: string[] = [];
    engine(
      {
        'GET /api/auth/me': admin,
        'GET /api/brand/print-jobs/7': { ...job(5), art_changed_at: '2026-12-16T10:00:00', art_changed_by: 'vendor', art_kept_at: null },
        'GET /api/brand/print-jobs/7/artwork': art,
        'POST /api/brand/print-jobs/7/keep-artwork': art,
      },
      calls,
    );
    open('/brand/bulk/jobs/7/artwork');
    expect(await screen.findByText(/A change here is for this job only/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use it for future jobs too' }));
    await waitFor(() => expect(calls.some((c) => c.startsWith('POST /api/brand/print-jobs/7/keep-artwork'))).toBe(true));
  });

  it('is locked once printing has started', async () => {
    engine({ 'GET /api/auth/me': admin, 'GET /api/brand/print-jobs/7': { ...job(5), status: 'in_progress' }, 'GET /api/brand/print-jobs/7/artwork': art });
    open('/brand/bulk/jobs/7/artwork');
    expect(await screen.findByText(/Printing has started, so the artwork of this job stays as it is/)).toBeInTheDocument();
    expect(screen.queryByText(/A change here is for this job only/)).not.toBeInTheDocument();
  });

  it('shows where the code is when it can no longer be changed', async () => {
    engine({ 'GET /api/auth/me': admin, 'GET /api/brand/print-jobs/7': { ...job(5), status: 'closed' }, 'GET /api/brand/print-jobs/7/artwork': art });
    open('/brand/bulk/jobs/7/artwork');
    expect(await screen.findByText(/SecureCode of 7.5 mm, 3 mm from the left and 6 mm from the top/)).toBeInTheDocument();
  });

  it('loads the printer’s change when a save is refused because of it', async () => {
    const changed = { ...art, art_changed_at: '2026-12-16T10:00:00', placement: { ...art.placement, x_mm: 9 } };
    let others = false;
    const asked: string[] = [];
    sessionStorage.setItem('userdashboard.token', 'test-session');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit = {}) => {
        const url = new URL(input, 'http://engine.test');
        if (init.method === 'PATCH') {
          asked.push(url.searchParams.get('seen') ?? '');
          others = true;
          return new Response(JSON.stringify({ detail: 'Someone else changed the artwork of this job after you opened it.' }), { status: 409 });
        }
        const body = url.pathname.endsWith('/me') ? admin : url.pathname.endsWith('/artwork') ? (others ? changed : art) : job(5);
        return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
      }),
    );
    open('/brand/bulk/jobs/7/artwork');
    fireEvent.change(await screen.findByLabelText('From left edge (mm)'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: /^Save placement/ }));
    expect(await screen.findByText(/Someone else changed the artwork/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText('From left edge (mm)')).toHaveValue(9));
    expect(asked).toEqual(['none']);
  });
});

describe('A closed job', () => {
  it('says when it was closed and what the vendor confirmed', async () => {
    engine({
      'GET /api/auth/me': admin,
      'GET /api/brand/print-jobs/7': {
        ...job(5), status: 'closed', closed_at: '2026-12-18T10:00:00', closed_by: 'sunil', attestation: { files_deleted: true, plates_destroyed: true, note: 'Two sheets torn' },
        counts: { assigned: 12, pending: 0, printed_ok: 12, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0 },
      },
    });
    open();
    expect(await screen.findByText(/print files are deleted and any plates destroyed/)).toBeInTheDocument();
    expect(screen.getByText(/by sunil/)).toBeInTheDocument();
    expect(screen.getByText('Two sheets torn')).toBeInTheDocument();
  });
});
