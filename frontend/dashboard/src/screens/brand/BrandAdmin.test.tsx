import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import JobStepper, { waitingOn } from '../../components/JobStepper';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account, PrintJob } from '../../lib/types';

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

function signedIn() {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  return { 'GET /api/auth/me': admin };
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

const person = (over: Record<string, unknown>) => ({
  id: 11,
  username: 'kim@aurelia.test',
  name: 'Kim',
  company: null,
  role: 'brand_member',
  permissions: ['scans'],
  status: 'active',
  mfa_enrolled: false,
  must_change_password: false,
  created_at: '2026-09-04T10:00:00',
  ...over,
});

const bossRow = person({ id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', permissions: [], mfa_enrolled: false });

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Brand team', () => {
  it('shows who is suspended and who has not set up an authenticator', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/brand/team': [bossRow, person({ status: 'suspended' }), person({ id: 12, username: 'new@aurelia.test', name: 'Nia', must_change_password: true })],
    });
    renderAt('/brand/team');
    expect(await screen.findByText('kim@aurelia.test')).toBeInTheDocument();
    expect(screen.getByText('Suspended')).toBeInTheDocument();
    expect(screen.getByText('No authenticator yet')).toBeInTheDocument();
    expect(screen.getByText('Has a temporary password')).toBeInTheDocument();
  });

  it('suspends someone only after a confirmation, then shows them as suspended', async () => {
    const suspend = vi.fn((): unknown => person({ status: 'suspended' }));
    const fetchMock = mockEngine({
      ...signedIn(),
      'GET /api/brand/team': [bossRow, person({})],
      'POST /api/brand/team/11/suspend': suspend,
    });
    renderAt('/brand/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for kim@aurelia.test' }));
    await user.click(screen.getByRole('menuitem', { name: 'Suspend' }));

    const dialog = await screen.findByRole('dialog', { name: /Suspend Kim/ });
    expect(suspend).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));

    await waitFor(() => expect(suspend).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Suspended')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/brand/team/11/suspend'))).toBe(true);
  });

  it("won't let you suspend or remove yourself", async () => {
    mockEngine({ ...signedIn(), 'GET /api/brand/team': [bossRow, person({})] });
    renderAt('/brand/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for boss@aurelia.test' }));
    expect(screen.getByRole('menuitem', { name: 'Suspend' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Remove access' })).toBeDisabled();
  });

  it('asks you to type the username before removing someone', async () => {
    const remove = vi.fn((): unknown => ({ ok: true }));
    mockEngine({ ...signedIn(), 'GET /api/brand/team': [bossRow, person({})], 'DELETE /api/brand/team/11': remove });
    renderAt('/brand/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for kim@aurelia.test' }));
    await user.click(screen.getByRole('menuitem', { name: 'Remove access' }));
    const dialog = await screen.findByRole('dialog', { name: /Remove Kim/ });
    const confirm = within(dialog).getByRole('button', { name: 'Remove access' });
    expect(confirm).toBeDisabled();
    await user.type(within(dialog).getByLabelText(/Type/), 'kim@aurelia.test');
    await user.click(confirm);
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('kim@aurelia.test')).not.toBeInTheDocument());
  });

  it('shows a new temporary password once after a reset', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/brand/team': [bossRow, person({})],
      'PATCH /api/brand/team/11': person({ must_change_password: true }),
    });
    renderAt('/brand/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for kim@aurelia.test' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reset password' }));
    const dialog = await screen.findByRole('dialog', { name: /Reset Kim/ });
    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByText(/New temporary password for kim@aurelia.test/)).toBeInTheDocument();
  });
});

describe('Brand activity', () => {
  it('describes events in plain words and pages back', async () => {
    const page = (events: unknown[], next: number | null) => ({ events, next_before: next });
    const ev = (seq: number, action: string, actor: string, names: Record<string, string> = {}) => ({ seq, at: '2026-09-06T10:00:00', actor, role: 'brand_admin', action, target: `account:${seq}`, names });
    const fetchMock = mockEngine({
      ...signedIn(),
      'GET /api/brand/activity': (url: URL) =>
        url.searchParams.get('before_seq') ? page([ev(1, 'team.add', 'boss@aurelia.test', { 'account:1': 'Nia' })], null) : page([ev(3, 'team.suspend', 'boss@aurelia.test', { 'account:3': 'Kim' }), ev(2, 'engagement.create', 'Platform admin', { 'vendor:4': 'PrintWorks' })], 2),
    });
    renderAt('/brand/activity');
    const user = userEvent.setup();
    expect(await screen.findByText('Suspended Kim')).toBeInTheDocument();
    expect(screen.getByText('Started working with PrintWorks')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Added Nia to the team')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show older' })).not.toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('before_seq=2'))).toBe(true);
  });

  it('is only for brand admins', async () => {
    sessionStorage.setItem('userdashboard.token', 'test-session');
    mockEngine({ 'GET /api/auth/me': { id: 9, username: 'kim', role: 'brand_member', brand_id: 2, permissions: ['scans'] } });
    renderAt('/brand/activity');
    expect(await screen.findByRole('heading', { name: 'Only a brand admin can open the activity log' })).toBeInTheDocument();
  });
});

describe('Brand vendors', () => {
  it('lists the presses each vendor has approved and warns when there are none', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/brand/vendors': [
        { id: 1, brand_id: 2, vendor_id: 4, vendor_name: 'PrintWorks', status: 'active', created_at: '2026-09-05T10:00:00', jobs: 3, jobs_open: 1, presses: [{ name: 'Heidelberg XL', technology: 'offset' }] },
        { id: 2, brand_id: 2, vendor_id: 5, vendor_name: 'NewPress', status: 'active', created_at: '2026-09-06T10:00:00', jobs: 0, jobs_open: 0, presses: [] },
      ],
      'GET /api/brand/vendors/directory': [],
    });
    renderAt('/brand/vendors');
    expect(await screen.findByText('Heidelberg XL')).toBeInTheDocument();
    expect(screen.getByText('(Offset)')).toBeInTheDocument();
    expect(screen.getByText('1 open')).toBeInTheDocument();
    expect(screen.getByText(/None approved yet/)).toBeInTheDocument();
  });

  it('adds a printing vendor that is not on TrueScan yet and shows its sign-in details once', async () => {
    const added = { id: 1, brand_id: 2, vendor_id: 9, vendor_name: 'Shree Prints', status: 'active', created_at: '2027-01-02T10:00:00', jobs: 0, jobs_open: 0, presses: [] };
    const sent: Record<string, unknown>[] = [];
    mockEngine({
      ...signedIn(),
      'GET /api/brand/vendors': () => (sent.length ? [added] : []),
      'GET /api/brand/vendors/directory': [],
      'POST /api/brand/vendors/new': (_url: URL, init: RequestInit) => {
        sent.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return { vendor: { id: 9, name: 'Shree Prints' }, admin: { username: 'shree.admin' }, engagement: added };
      },
    });
    renderAt('/brand/vendors');
    const user = userEvent.setup();
    const button = await screen.findByRole('button', { name: 'Add this vendor' });
    expect(button).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Work with this vendor' })).not.toBeInTheDocument(); // nothing to choose from
    await user.type(screen.getByLabelText('Company name'), ' Shree Prints ');
    await user.type(screen.getByLabelText('First admin: username or email'), 'shree.admin');
    await user.click(button);

    const card = await screen.findByRole('region', { name: 'Sign-in details for Shree Prints' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ name: 'Shree Prints', admin_username: 'shree.admin', admin_name: null });
    const password = String(sent[0]?.admin_password);
    expect(password).toHaveLength(16);
    expect(within(card).getByText(password)).toBeInTheDocument();
    expect(within(card).getByText(/ask TrueScan to reset it/)).toBeInTheDocument();
    expect(await screen.findByText(/None approved yet/)).toBeInTheDocument(); // in the list straight away
    expect(screen.queryByRole('button', { name: 'Add this vendor' })).not.toBeInTheDocument(); // one password at a time

    await user.click(within(card).getByRole('button', { name: 'Done' }));
    expect(screen.queryByText(password)).not.toBeInTheDocument();
    expect(screen.getByLabelText('Company name')).toHaveValue('');
    expect(screen.getByLabelText('Temporary password')).not.toHaveValue(password);
  });

  it('offers the vendors already on TrueScan as well, and keeps what was typed when a new one is refused', async () => {
    const chosen = vi.fn((_url: URL, _init: RequestInit): unknown => ({ id: 1, vendor_id: 4, vendor_name: 'PrintWorks', status: 'active' }));
    mockEngine({
      ...signedIn(),
      'GET /api/brand/vendors': [],
      'GET /api/brand/vendors/directory': [{ id: 4, name: 'PrintWorks' }],
      'POST /api/brand/vendors': chosen,
    });
    renderAt('/brand/vendors');
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText('Company name'), 'PrintWorks');
    await user.type(screen.getByLabelText('First admin: username or email'), 'print.admin');
    await user.click(screen.getByRole('button', { name: 'Add this vendor' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByLabelText('Company name')).toHaveValue('PrintWorks');

    await user.selectOptions(screen.getByLabelText('Vendor'), 'PrintWorks');
    await user.click(screen.getByRole('button', { name: 'Work with this vendor' }));
    await waitFor(() => expect(chosen).toHaveBeenCalledTimes(1));
    expect(JSON.parse(String(chosen.mock.calls[0]?.[1].body))).toEqual({ vendor_id: 4 });
  });

  it('asks before ending a vendor engagement and says how many jobs are open', async () => {
    const revoke = vi.fn((): unknown => ({ ok: true }));
    mockEngine({
      ...signedIn(),
      'GET /api/brand/vendors': [{ id: 1, brand_id: 2, vendor_id: 4, vendor_name: 'PrintWorks', status: 'active', created_at: '2026-09-05T10:00:00', jobs: 3, jobs_open: 2, presses: [] }],
      'GET /api/brand/vendors/directory': [],
      'DELETE /api/brand/vendors/4': revoke,
    });
    renderAt('/brand/vendors');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Stop working together' }));
    const dialog = await screen.findByRole('dialog', { name: /Stop working with PrintWorks/ });
    expect(within(dialog).getByText(/2 jobs are still open/)).toBeInTheDocument();
    expect(revoke).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Stop working together' }));
    await waitFor(() => expect(revoke).toHaveBeenCalledTimes(1));
  });
});

describe('Getting started checklist', () => {
  const emptyOverview = {
    brand: { id: 2, name: 'Aurelia', sample: false },
    days: 30,
    kpis: { scans: 0, genuine: 0, not_verified: 0, suspicious: 0, counterfeit: 0, labels_scanned: 0, open_reports: 0, new_warranties: 0 },
    series: [],
    points: [],
    attention: [],
  };
  const job = (status: string) => ({ id: 1, name: 'Run', legacy: false, status, vendor_name: 'PrintWorks', counts: null });

  it('lists what is left for a new brand', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/brand/overview': emptyOverview,
      'GET /api/brand/artwork': [],
      'GET /api/brand/products': [],
      'GET /api/brand/vendors': [],
      'GET /api/brand/print-jobs': [],
      'GET /api/brand/team': [bossRow],
    });
    renderAt('/brand/overview');
    expect(await screen.findByText('Getting started')).toBeInTheDocument();
    expect(screen.getByText('4 steps left')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add a vendor' })).toHaveAttribute('href', '/brand/vendors');
  });

  it('goes away once everything is done', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/brand/overview': emptyOverview,
      'GET /api/brand/products': [{ name: 'Serum' }],
      'GET /api/brand/vendors': [{ id: 1, vendor_id: 4, status: 'active' }],
      'GET /api/brand/print-jobs': [job('closed')],
      'GET /api/brand/team': [bossRow],
    });
    renderAt('/brand/overview');
    await screen.findByRole('heading', { name: 'Overview' });
    await waitFor(() => expect(screen.queryByText('Getting started')).not.toBeInTheDocument());
  });
});

describe('Job stepper', () => {
  const base = { status: 'offered', vendor_name: 'PrintWorks', press_name: null, counts: null, legacy: false } as const;

  it('says who a job is waiting on, from each side', () => {
    expect(waitingOn(base, 'brand')).toMatch(/Waiting on PrintWorks/);
    expect(waitingOn(base, 'vendor')).toMatch(/Waiting on you: accept/);
    expect(waitingOn({ ...base, status: 'draft', vendor_name: null }, 'brand')).toMatch(/Waiting on you: choose a printing vendor/);
    expect(waitingOn({ ...base, status: 'in_progress', counts: { assigned: 500, printed_ok: 200, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0, pending: 300 } }, 'brand')).toMatch(/200 of 500/);
  });

  it('marks the current step and the finished ones', () => {
    render(<JobStepper job={{ ...base, status: 'in_progress', needs_attention: false } as unknown as PrintJob} perspective="brand" />);
    const steps = screen.getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveClass('done');
    expect(steps[1]).toHaveClass('done');
    expect(steps[2]).toHaveAttribute('aria-current', 'step');
    expect(steps[3]).toHaveClass('todo');
  });
});
