import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account, VendorJobDetail } from '../../lib/types';
import { jobSteps } from './VendorJob';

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

const GRANTS = ['job:read', 'job:accept', 'job:download', 'job:declare', 'job:close', 'press:manage', 'team:manage', 'artwork:adjust'];
const admin: Account = {
  id: 9, username: 'boss@printworks', name: 'Boss', role: 'vendor_admin', brand_id: null, vendor_id: 4, vendor_name: 'PrintWorks', permissions: [],
  permissions_granted: GRANTS,
} as Account;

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

const counts = (over: Record<string, number> = {}) => ({ assigned: 100, printed_ok: 0, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0, pending: 100, ...over });
const job = (over: Record<string, unknown>) => ({
  id: 1, name: 'Diwali run', brand_id: 2, brand_name: 'Aurelia', quantity: 100, legacy: false, status: 'offered', vendor_id: 4,
  vendor_name: 'PrintWorks', press_name: null, due_on: null, first_serial: 'AC0001', last_serial: 'AC0100', counts: counts(),
  files: [], downloads: [], declarations: [], ...over,
});
const press = (over: Record<string, unknown>) => ({
  id: 1, vendor_id: 4, name: 'Heidelberg', technology: 'offset', dpi: 2400, substrate: null, notes: null, status: 'approved',
  created_at: '2026-09-04T10:00:00', decision_note: null, ...over,
});
const member = (over: Record<string, unknown>) => ({
  id: 21, username: 'floor@printworks', name: 'Floor', role: 'vendor_operator', must_change_password: false, status: 'active',
  mfa_enrolled: false, created_at: '2026-09-04T10:00:00', ...over,
});

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Vendor home', () => {
  it('sorts jobs into what needs doing and warns when there is no approved press', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/vendor/jobs': [
        job({ id: 1, name: 'To accept run', status: 'offered' }),
        job({ id: 2, name: 'On the press', status: 'in_progress', counts: counts({ printed_ok: 40, pending: 60 }) }),
        job({ id: 3, name: 'All declared', status: 'in_progress', counts: counts({ printed_ok: 100, pending: 0 }) }),
        job({ id: 4, name: 'Old one', status: 'closed', counts: counts({ printed_ok: 100, pending: 0 }) }),
      ],
      'GET /api/vendor/presses': [press({ id: 1, status: 'pending' }), press({ id: 2, name: 'Old press', status: 'rejected', decision_note: 'Too coarse' })],
    });
    renderAt('/vendor/home');
    expect(await screen.findByRole('heading', { name: 'To accept' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Printing now' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Ready to close' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'To accept run' })).toHaveAttribute('href', '/vendor/jobs/1');
    expect(screen.getByRole('link', { name: 'On the press' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All declared' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Old one' })).not.toBeInTheDocument();
    expect(screen.getByText(/Your press is waiting for approval/)).toBeInTheDocument();
    expect(screen.getByText(/Old press was not approved/)).toBeInTheDocument();
  });

  it('says so when nothing has been offered yet', async () => {
    mockEngine({ ...signedIn(), 'GET /api/vendor/jobs': [], 'GET /api/vendor/presses': [press({})] });
    renderAt('/vendor/home');
    expect(await screen.findByText(/No print jobs have been offered to you yet/)).toBeInTheDocument();
    expect(screen.queryByText(/no approved press/)).not.toBeInTheDocument();
  });
});

describe('Vendor job steps', () => {
  const can = { accept: true, download: true, declareAll: true, close: true };
  const states = (j: unknown, c = can) => Object.fromEntries(jobSteps(j as VendorJobDetail, c).map((s) => [s.key, s.state]));

  it('points at the next thing to do', () => {
    expect(states(job({ status: 'offered' }))).toEqual({ accept: 'next', download: 'later', declare: 'later', close: 'later' });
    expect(states(job({ status: 'accepted' }))).toEqual({ accept: 'done', download: 'next', declare: 'later', close: 'later' });
    const files = [{ index: 0, from_serial: 'AC0001', to_serial: 'AC0050', units: 50 }, { index: 1, from_serial: 'AC0051', to_serial: 'AC0100', units: 50 }];
    const took = (...n: number[]) => n.map((file) => ({ file, at: '2026-09-06T10:00:00', by: 'boss' }));
    // One of two files is not yet all of them.
    expect(states(job({ status: 'in_progress', files, downloads: took(0) }))).toEqual({ accept: 'done', download: 'next', declare: 'later', close: 'later' });
    expect(states(job({ status: 'in_progress', files, downloads: took(0, 1) }))).toEqual({ accept: 'done', download: 'done', declare: 'next', close: 'later' });
    expect(states(job({ status: 'in_progress', counts: counts({ printed_ok: 100, pending: 0 }) }))).toEqual({ accept: 'done', download: 'done', declare: 'done', close: 'next' });
  });

  it('explains what an operator cannot do', () => {
    const operator = { accept: false, download: false, declareAll: false, close: false };
    const steps = jobSteps(job({ status: 'in_progress' }) as unknown as VendorJobDetail, operator);
    expect(steps.find((s) => s.key === 'declare')?.locked).toMatch(/Operators can report rejected or voided/);
    expect(steps.find((s) => s.key === 'close')?.locked).toMatch(/vendor admin closes/);
  });

  it('shows the stepper and the step list on the job page', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/vendor/jobs/1': job({ status: 'accepted', press_name: 'Heidelberg' }),
      'GET /api/vendor/presses': [press({})],
    });
    renderAt('/vendor/jobs/1');
    expect(await screen.findByRole('region', { name: 'Where this job is' })).toBeInTheDocument();
    expect(screen.getByText(/Waiting on you: download the print files/)).toBeInTheDocument();
    const where = screen.getByRole('region', { name: 'Where this job is' });
    expect(within(where).getByText('Download and print').closest('li')).toHaveAttribute('aria-current', 'step');
    expect(within(where).getByText('Accept').closest('li')).toHaveClass('done');
  });
});

describe('A job the brand took back', () => {
  it('says so instead of only "not found"', async () => {
    const user = userEvent.setup();
    mockEngine({ ...signedIn(), 'GET /api/vendor/jobs/1': job({}), 'GET /api/vendor/presses': [press({})] });
    renderAt('/vendor/jobs/1');
    await user.click(await screen.findByRole('button', { name: 'Accept job' }));
    expect(await screen.findByText('This job is no longer offered to you. Ask Aurelia.')).toBeInTheDocument();
  });
});

describe('Vendor presses', () => {
  it('shows why a press was refused and sends it again with corrections', async () => {
    const resubmit = vi.fn((_url: URL, init: RequestInit): unknown => ({ ...press({ id: 5, status: 'pending' }), ...JSON.parse(String(init.body)) }));
    const fetchMock = mockEngine({
      ...signedIn(),
      'GET /api/vendor/presses': [press({ id: 5, name: 'Old press', status: 'rejected', decision_note: 'Resolution too low', dpi: 600 })],
      'POST /api/vendor/presses/5/resubmit': resubmit,
    });
    renderAt('/vendor/presses');
    const user = userEvent.setup();
    expect(await screen.findByText('Resolution too low')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Fix and send again' }));
    expect(screen.getByRole('heading', { name: 'Send Old press again' })).toBeInTheDocument();
    const dpi = screen.getByLabelText('Resolution in dpi (optional)');
    expect(dpi).toHaveValue(600);
    await user.clear(dpi);
    await user.type(dpi, '2400');
    await user.click(screen.getByRole('button', { name: 'Send for approval again' }));
    await waitFor(() => expect(resubmit).toHaveBeenCalledTimes(1));
    const sent = JSON.parse(String(fetchMock.mock.calls.find(([u]) => String(u).includes('/resubmit'))?.[1]?.body));
    expect(sent).toMatchObject({ name: 'Old press', dpi: 2400 });
  });

  it('offers no resubmit button for presses that are not rejected', async () => {
    mockEngine({ ...signedIn(), 'GET /api/vendor/presses': [press({ status: 'approved' }), press({ id: 2, name: 'Waiting', status: 'pending' })] });
    renderAt('/vendor/presses');
    await screen.findByText('Waiting');
    expect(screen.queryByRole('button', { name: 'Fix and send again' })).not.toBeInTheDocument();
  });
});

describe('Vendor team', () => {
  it('shows who is suspended and suspends someone only after a confirmation', async () => {
    const suspend = vi.fn((): unknown => member({ status: 'suspended' }));
    mockEngine({
      ...signedIn(),
      'GET /api/vendor/team': [member({ id: 9, username: 'boss@printworks', name: 'Boss', role: 'vendor_admin' }), member({}), member({ id: 22, username: 'old@printworks', name: 'Old', status: 'suspended' })],
      'POST /api/vendor/team/21/suspend': suspend,
    });
    renderAt('/vendor/team');
    const user = userEvent.setup();
    expect(await screen.findByText('floor@printworks')).toBeInTheDocument();
    expect(screen.getAllByText('Suspended')).toHaveLength(1);
    expect(screen.getByText('No authenticator yet')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Actions for floor@printworks' }));
    await user.click(screen.getByRole('menuitem', { name: 'Suspend' }));
    const dialog = await screen.findByRole('dialog', { name: /Suspend Floor/ });
    expect(suspend).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Suspend' }));
    await waitFor(() => expect(suspend).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getAllByText('Suspended')).toHaveLength(2));
  });

  it('shows a one-time temporary password after a reset, and blocks acting on yourself', async () => {
    mockEngine({
      ...signedIn(),
      'GET /api/vendor/team': [member({ id: 9, username: 'boss@printworks', name: 'Boss', role: 'vendor_admin' }), member({})],
      'POST /api/vendor/team/21/reset-password': member({ must_change_password: true }),
    });
    renderAt('/vendor/team');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Actions for boss@printworks' }));
    expect(screen.getByRole('menuitem', { name: 'Suspend' })).toBeDisabled();
    expect(screen.getByRole('menuitem', { name: 'Remove access' })).toBeDisabled();
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Actions for floor@printworks' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reset password' }));
    const dialog = await screen.findByRole('dialog', { name: /Reset Floor/ });
    await user.click(within(dialog).getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByText(/New temporary password for floor@printworks/)).toBeInTheDocument();
  });
});

describe('Vendor activity', () => {
  it('describes events in plain words and pages back', async () => {
    const ev = (seq: number, action: string, actor: string, names: Record<string, string>) => ({ seq, at: '2026-09-06T10:00:00', actor, role: 'vendor_admin', action, target: `press:${seq}`, names });
    mockEngine({
      ...signedIn(),
      'GET /api/vendor/activity': (url: URL) =>
        url.searchParams.get('before_seq')
          ? { events: [ev(1, 'press.register', 'boss@printworks', { 'press:1': 'Heidelberg' })], next_before: null }
          : { events: [ev(3, 'press.approved', 'Platform admin', { 'press:3': 'Heidelberg' }), ev(2, 'engagement.create', 'Aurelia', { 'brand:2': 'Aurelia' })], next_before: 2 },
    });
    renderAt('/vendor/activity');
    const user = userEvent.setup();
    expect(await screen.findByText('Platform admin approved Heidelberg')).toBeInTheDocument();
    expect(screen.getByText('Aurelia started working with you')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show older' }));
    expect(await screen.findByText('Added the press Heidelberg')).toBeInTheDocument();
  });

  it('is not open to operators', async () => {
    sessionStorage.setItem('userdashboard.token', 'test-session');
    mockEngine({
      'GET /api/auth/me': { id: 10, username: 'floor', role: 'vendor_operator', brand_id: null, vendor_id: 4, vendor_name: 'PrintWorks', permissions: [] },
      'GET /api/vendor/jobs': [],
      'GET /api/vendor/presses': [],
    });
    renderAt('/vendor/activity');
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
  });
});
