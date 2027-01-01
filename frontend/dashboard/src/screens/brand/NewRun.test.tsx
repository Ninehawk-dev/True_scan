import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account, ArtworkConfig, Placement } from '../../lib/types';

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

describe('New print job', () => {
  it('starts a repeat run at the batch, with the product, quantity and serials carried over', async () => {
    engine();
    renderAt('/brand/bulk/new?product=Face%20Serum');

    expect(await screen.findByRole('heading', { name: /2\. This batch/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Batch number')).toHaveValue('');
    expect(screen.getByLabelText('How many labels?')).toHaveValue(200);
    expect(screen.getByText('FS-00043 → FS-00242')).toBeInTheDocument();

    // The expiry follows the manufactured date by the last batch's shelf life.
    fireEvent.change(screen.getByLabelText('Manufactured'), { target: { value: '2026-03-01' } });
    expect(screen.getByLabelText('Expiry')).toHaveValue('2028-02-29');
  });

  it('says which detail is missing, next to its field', async () => {
    engine({ 'GET /api/brand/run-defaults': { products: [], defaults: null, next_serial_start: 1 } });
    renderAt('/brand/bulk/new');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Next: batch' }));

    expect(await screen.findByText('Enter the product name.')).toBeInTheDocument();
    expect(screen.getByText('Enter the description.')).toBeInTheDocument();
    expect(screen.queryByText(/Fill in every product detail/)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Product name')).toHaveAttribute('aria-invalid', 'true');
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
    await user.type(screen.getByLabelText('Batch number'), 'B2');
    fireEvent.change(screen.getByLabelText('Manufactured'), { target: { value: '2026-03-01' } });
    await user.click(screen.getByRole('button', { name: 'Next: artwork and print' }));

    expect(await screen.findByText(/3 of these serials already exist/)).toBeInTheDocument();
    expect(check).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { name: /2\. This batch/ })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start at 60 instead' }));
    expect(screen.getByLabelText('First number')).toHaveValue(60);
    await waitFor(() => expect(screen.queryByText(/3 of these serials already exist/)).not.toBeInTheDocument());
  });
});

describe('The label type of a print job', () => {
  const staff: Account = { id: 0, username: 'godmode', name: 'Godmode', role: 'godmode', brand_id: null, permissions: [] };
  // Saved with a QR of its own, as every artwork made before the corner QR was.
  const artwork = {
    id: 6, brand_id: 3, name: 'Bench label', filename: 'a.pdf', artwork_url: 'x', quiet_mm: 1,
    pages: [{ width_mm: 45, height_mm: 26, trim_box: false }],
    placement: { page: 0, x_mm: 3, y_mm: 6, size_mm: 7.5, rotation: 0, white_backing: true, qr: { x_mm: 22, y_mm: 6, size_mm: 14 } },
    sheet: { enabled: false, paper: 'A4', orientation: 'portrait', margin_mm: 10, gutter_mm: 10, columns: null, rows: null, crop_marks: true },
    papers: { A4: [210, 297] },
  } as unknown as ArtworkConfig;

  function start(account: Account, more: Record<string, Handler | unknown> = {}) {
    const sent: { placement?: Placement; label_format?: string } = {};
    if (account.role === 'godmode') sessionStorage.setItem('userdashboard.viewBrand', JSON.stringify({ id: 3, name: 'Test brand' }));
    engine({
      'GET /api/auth/me': account,
      'GET /api/brand/artwork': [artwork],
      'POST /api/brand/print-jobs/check': { ok: true, problems: [], warnings: [], next_serial_start: 43 },
      'POST /api/brand/print-jobs': (_url: URL, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { label_format: string; placement: Placement };
        sent.label_format = body.label_format;
        sent.placement = body.placement;
        return { id: 9, name: 'Run', quantity: 200, product: lastRun.product, first_serial: 'FS-00043', last_serial: 'FS-00242', files: [], vendor_name: null };
      },
      ...more,
    });
    renderAt('/brand/bulk/new?product=Face%20Serum');
    return sent;
  }

  async function toArtwork(user: ReturnType<typeof userEvent.setup>, change = true) {
    fireEvent.change(await screen.findByLabelText('Batch number'), { target: { value: 'B2' } });
    fireEvent.change(screen.getByLabelText('Manufactured'), { target: { value: '2026-03-01' } });
    await user.click(screen.getByRole('button', { name: 'Next: artwork and print' }));
    await user.selectOptions(await screen.findByLabelText('Artwork you uploaded before'), '6');
    // Artwork used before opens folded, with its place in words.
    const open = await screen.findByRole('button', { name: 'Change position, QR or sheet' });
    if (change) await user.click(open);
  }

  it('is colour for platform staff, with the small QR in the corner, without opening Advanced', async () => {
    const sent = start(staff);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /2\. This batch/ });
    const type = screen.getByLabelText('Label type');
    expect(type).toHaveValue('NH-C1');
    expect(type.closest('details')).toBeNull();
    await toArtwork(user);

    expect(screen.getByLabelText('Where the QR goes')).toHaveValue('corner');
    expect(screen.queryByLabelText('QR size (mm)')).not.toBeInTheDocument();
    expect(screen.getByText('Colour matrix NH-C1')).toBeInTheDocument();
    // The QR follows the code when the code moves.
    fireEvent.change(screen.getByLabelText('From left edge (mm)'), { target: { value: '10' } });
    await user.click(screen.getByRole('button', { name: 'Create 200 labels' }));
    await waitFor(() => expect(sent.label_format).toBe('NH-C1'));
    expect(sent.placement?.qr).toMatchObject({ joined: 'corner', link: 'common', x_mm: 18.792, size_mm: 4.929 });
  });

  it('keeps a QR of its own when staff choose that, and when they choose the classic label', async () => {
    const sent = start(staff);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /2\. This batch/ });
    await toArtwork(user);
    await user.selectOptions(screen.getByLabelText('Where the QR goes'), 'own');
    expect(screen.getByLabelText('QR size (mm)')).toHaveValue(14);
    await user.selectOptions(screen.getByLabelText('Where the QR goes'), 'corner');
    await user.click(screen.getByRole('button', { name: 'Back' }));
    await user.selectOptions(screen.getByLabelText('Label type'), 'classic');
    await user.click(screen.getByRole('button', { name: 'Next: artwork and print' }));
    expect(await screen.findByLabelText('QR size (mm)')).toHaveValue(14);
    // The small QR in the corner is only for the colour label.
    expect(screen.getByLabelText('Where the QR goes')).toHaveValue('own');
    expect(screen.queryByRole('option', { name: /SecureCode's corner/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create 200 labels' }));
    await waitFor(() => expect(sent.label_format).toBe('classic'));
    expect(sent.placement?.qr?.joined ?? null).toBeNull();
  });

  it('warns about a test QR address without opening the fields', async () => {
    start(admin, { 'GET /api/brand/run-defaults': { products: [], defaults: lastRun, next_serial_start: 43, qr_address_is_test: true } });
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /2\. This batch/ });
    await toArtwork(user, false);
    expect(screen.getByText(/Don't print these for sale/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change position, QR or sheet' }));
    expect(screen.getAllByText(/Don't print these for sale/)).toHaveLength(1);
  });

  it('stays classic for a brand, which is not shown the choice', async () => {
    const sent = start(admin);
    const user = userEvent.setup();
    await screen.findByRole('heading', { name: /2\. This batch/ });
    expect(screen.queryByLabelText('Label type')).not.toBeInTheDocument();
    await toArtwork(user);
    // The small QR in the corner is only for the colour label.
    expect(screen.getByLabelText('Where the QR goes')).toHaveValue('own');
    expect(screen.queryByRole('option', { name: /SecureCode's corner/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Create 200 labels' }));
    await waitFor(() => expect(sent.label_format).toBe('classic'));
    expect(sent.placement?.qr).toEqual({ x_mm: 22, y_mm: 6, size_mm: 14 });
  });
});
