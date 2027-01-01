import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import ConfirmDialog from '../../components/ConfirmDialog';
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

const godmode: Account = { id: 'godmode', username: 'godmode', role: 'godmode', brand_id: null, permissions: [] };

function signedInAsGodmode() {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  return { 'GET /api/auth/me': godmode };
}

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

const member = (over: Record<string, unknown>) => ({
  id: 11,
  username: 'kim@aurelia.test',
  name: 'Kim',
  role: 'brand_member',
  permissions: ['scans'],
  status: 'active',
  mfa_enrolled: false,
  must_change_password: false,
  created_at: '2026-09-04T10:00:00',
  ...over,
});

const brandRecord = {
  brand: { id: 1, name: 'Aurelia', status: 'active', sample: false, created_at: '2026-09-02T10:00:00' },
  stats: { labels: 120, scans_30d: 40, genuine_30d: 38, open_reports: 1, jobs_open: 1 },
  series: [],
  team: [member({ id: 10, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', permissions: [] }), member({})],
  vendors: [{ vendor_id: 4, vendor_name: 'PrintWorks', status: 'active', since: '2026-09-05T10:00:00', jobs: 1 }],
  jobs: [
    {
      id: 7,
      name: 'Diwali run',
      brand_id: 1,
      brand_name: 'Aurelia',
      vendor_id: 4,
      vendor_name: 'PrintWorks',
      status: 'in_progress',
      legacy: false,
      quantity: 500,
      counts: { assigned: 500, printed_ok: 200, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0, pending: 300 },
      needs_attention: false,
      overdue: false,
      due_on: null,
      created_at: '2026-09-06T10:00:00',
    },
  ],
};

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Godmode console', () => {
  it('opens a brand as a record with its team, vendors and print jobs', async () => {
    mockEngine({ ...signedInAsGodmode(), 'GET /api/godmode/brands/1': brandRecord });
    renderAt('/godmode/brands/1');
    const user = userEvent.setup();

    expect(await screen.findByRole('heading', { name: /Aurelia/ })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('PlatformOrganisationsBrandsRecord');
    expect(screen.getByRole('button', { name: 'Suspend' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open dashboard' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Team/ }));
    expect(await screen.findByText('kim@aurelia.test')).toBeInTheDocument();
    expect(screen.getByText('boss@aurelia.test')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Print jobs/ }));
    expect(await screen.findByText('Diwali run')).toBeInTheDocument();
    expect(screen.getByText('200 of 500')).toBeInTheDocument();
  });

  it('suspends a brand only after a confirmation, and tells the engine', async () => {
    const fetchMock = mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/brands/1': brandRecord,
      'PATCH /api/godmode/brands/1': { id: 1, name: 'Aurelia', status: 'suspended' },
    });
    renderAt('/godmode/brands/1');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Suspend' }));
    expect(fetchMock.mock.calls.some((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH')).toBe(false);

    const dialog = await screen.findByRole('dialog', { name: 'Suspend Aurelia?' });
    await user.click(within(dialog).getByRole('button', { name: 'Suspend brand' }));
    await waitFor(() => {
      const patch = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH');
      expect(JSON.parse(String((patch?.[1] as RequestInit).body))).toEqual({ status: 'suspended' });
    });
  });

  it('resets a password and shows the new one once', async () => {
    const fetchMock = mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/accounts': [
        { ...member({}), company: null, brand_id: 1, brand: 'Aurelia', vendor_id: null, vendor: null },
      ],
      'POST /api/godmode/accounts/11/reset-password': { ok: true },
    });
    renderAt('/godmode/people');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for kim@aurelia.test' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reset password' }));
    const dialog = await screen.findByRole('dialog', { name: /Reset kim@aurelia.test's password/ });
    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));

    expect(await screen.findByText('New sign-in details for kim@aurelia.test')).toBeInTheDocument();
    const post = fetchMock.mock.calls.find((c) => String(c[0]).includes('reset-password'));
    const sent = JSON.parse(String((post?.[1] as RequestInit).body)) as { temp_password: string };
    expect(sent.temp_password).toHaveLength(16);
    expect(screen.getByText(sent.temp_password)).toBeInTheDocument();
  });

  it('only offers "let them sign in again" for a suspended account', async () => {
    mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/accounts': [{ ...member({ status: 'suspended' }), company: null, brand_id: 1, brand: 'Aurelia', vendor_id: null, vendor: null }],
    });
    renderAt('/godmode/people');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for kim@aurelia.test' }));
    expect(screen.getByRole('menuitem', { name: 'Let them sign in again' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Suspend' })).toBeNull();
  });

  it('adds a printing vendor, shows its sign-in details once, and says which vendors a brand added', async () => {
    const vendor = (over: Record<string, unknown>) => ({ id: 4, name: 'PrintWorks', status: 'active', created_at: '2026-09-02T10:00:00', admins: 1, operators: 0, brands: 1, presses: 1, jobs: 0, added_by_brand_name: null, ...over });
    const fetchMock = mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/vendors': [vendor({}), vendor({ id: 5, name: 'Shree Prints', added_by_brand_name: 'Aurelia' })],
      'POST /api/godmode/vendors': { vendor: vendor({ id: 6, name: 'New Press' }), admin: { username: 'new.press' } },
    });
    renderAt('/godmode/vendors');
    const user = userEvent.setup();
    expect(await screen.findByText('Added by Aurelia')).toBeInTheDocument();
    expect(screen.getAllByText(/^Added by/)).toHaveLength(1);

    await user.type(screen.getByLabelText('Company name'), 'New Press');
    await user.type(screen.getByLabelText('First admin: username or email'), 'new.press');
    await user.click(screen.getByRole('button', { name: 'Create vendor and admin' }));
    const card = await screen.findByRole('region', { name: "Sign-in details for New Press's admin" });
    const post = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'POST');
    const sent = JSON.parse(String((post?.[1] as RequestInit).body)) as { name: string; admin_password: string };
    expect(sent.name).toBe('New Press');
    expect(within(card).getByText(sent.admin_password)).toBeInTheDocument();
  });

  it('filters the activity log through the engine, and pages back', async () => {
    const fetchMock = mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/brands': [],
      'GET /api/godmode/vendors': [],
      'GET /api/godmode/audit': (url: URL) =>
        url.searchParams.get('before_seq')
          ? { events: [{ seq: 1, at: '2026-09-01T10:00:00', action: 'brand.create', target: 'brand:1', names: { 'brand:1': 'Aurelia' }, actor: { username: 'godmode' }, ip: null, hash: 'x' }], chain: { ok: true, checked: 2 }, next_before: null }
          : { events: [{ seq: 2, at: '2026-09-02T10:00:00', action: 'team.add', target: 'account:3', names: { 'account:3': 'Kim' }, actor: { username: 'boss' }, ip: null, hash: 'y' }], chain: { ok: true, checked: 2 }, next_before: 2 },
    });
    renderAt('/godmode/activity');
    const user = userEvent.setup();
    expect(await screen.findByText('Added Kim to the team')).toBeInTheDocument();
    expect(screen.getByText(/Log intact/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Created the brand Aurelia')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).toBeNull();

    await user.selectOptions(screen.getByLabelText('Kind of activity'), 'Sign-ins');
    await user.click(screen.getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(fetchMock.mock.calls.some((c) => String(c[0]).includes('prefix=auth.'))).toBe(true));
  });

  it('tells Godmode what to fix on the system page, in plain words', async () => {
    mockEngine({
      ...signedInAsGodmode(),
      'GET /api/godmode/system': {
        db: { ok: true, kind: 'mongodb', error: null },
        queue: { queued: 0, running: 0, done: 4, dead: 0 },
        engine_version: 'cdp-1',
        audit: { last_seq: 12, last_at: '2026-09-02T10:00:00', anchor_age_minutes: null },
        checks: [
          { key: 'https', label: 'Secure connection (HTTPS)', ok: false, detail: 'Passwords and sessions travel unencrypted.', fix: 'Point a domain at the server and add a certificate.' },
          { key: 'production', label: 'Running in production mode', ok: true, detail: 'Production safety checks are on.', fix: null },
        ],
      },
      'GET /api/godmode/security': {
        failed: { count: 1, recent: [{ seq: 5, at: '2026-09-02T10:00:00', who: 'intruder', ip: '10.0.0.1' }] },
        blocked: { count: 0, recent: [] },
        suspended: { count: 0, recent: [] },
      },
    });
    renderAt('/godmode/system');
    expect(await screen.findByText('Passwords and sessions travel unencrypted.')).toBeInTheDocument();
    expect(screen.getByText(/To fix: Point a domain/)).toBeInTheDocument();
    expect(screen.getByText('1 thing to fix')).toBeInTheDocument();
    expect(await screen.findByText('intruder')).toBeInTheDocument();
  });
});

describe('ConfirmDialog', () => {
  it('keeps a destructive button off until the name is typed', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog danger title="Remove kim?" confirmLabel="Remove permanently" typeToConfirm="kim" onConfirm={onConfirm} onCancel={() => undefined}>
        <p>This can't be undone.</p>
      </ConfirmDialog>,
    );
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Remove permanently' });
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(/Type kim to confirm/), 'ki');
    expect(button).toBeDisabled();
    await user.type(screen.getByLabelText(/Type kim to confirm/), 'm');
    expect(button).toBeEnabled();
    await user.click(button);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('requires a reason when it asks for one, and hands it over', async () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog title="Don't approve?" confirmLabel="Don't approve" reason={{ label: 'Why?', required: true }} onConfirm={onConfirm} onCancel={() => undefined} />,
    );
    const user = userEvent.setup();
    expect(screen.getByRole('button', { name: "Don't approve" })).toBeDisabled();
    await user.type(screen.getByLabelText('Why?'), 'Send a print sample');
    await user.click(screen.getByRole('button', { name: "Don't approve" }));
    expect(onConfirm).toHaveBeenCalledWith('Send a print sample');
  });
});
