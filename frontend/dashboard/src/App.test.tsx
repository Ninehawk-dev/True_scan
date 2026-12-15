import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import App from './App';
import { ToastProvider } from './components/ui';
import { setToken } from './lib/api';
import { SessionProvider } from './lib/session';
import type { Account, Overview } from './lib/types';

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

function signedIn(account: Account) {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  return { 'GET /api/auth/me': account };
}

const emptyOverview: Overview = {
  brand: { id: 1, name: 'NINEHAWK', sample: true },
  days: 30,
  kpis: { scans: 0, genuine: 0, not_verified: 0, suspicious: 0, counterfeit: 0, labels_scanned: 0, open_reports: 0, new_warranties: 0 },
  series: [],
  points: [],
  attention: [],
};

describe('UserDashboard access', () => {
  it('asks a signed-out visitor to sign in, with nothing pre-filled', async () => {
    setToken(null);
    mockEngine({});
    renderAt('/brand/overview');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByLabelText('Username')).toHaveValue('');
    expect(screen.getByLabelText('Password')).toHaveValue('');
  });

  it('shows a brand member only the sections they were given', async () => {
    const member: Account = { id: 5, username: 'rahul', role: 'brand_member', brand_id: 2, permissions: ['offers'], brand_name: 'Aurelia' };
    mockEngine({
      'POST /api/auth/login': { token: 'new-session', account: member },
      'GET /api/brand/offers': [],
    });
    renderAt('/sign-in');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Username'), 'rahul');
    await user.type(screen.getByLabelText('Password'), 'a-password-typed-in-test');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Offers & ads' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Offers & ads' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Scans' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Team & access' })).toBeNull();
    expect(sessionStorage.getItem('userdashboard.token')).toBe('new-session');
    expect(localStorage.getItem('userdashboard.token')).toBeNull();
  });

  it('sends an account on a temporary password to choose its own first', async () => {
    mockEngine(signedIn({ id: 7, username: 'priya', role: 'brand_admin', brand_id: 2, permissions: [], must_change_password: true }));
    renderAt('/brand/overview');
    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
  });

  it('does not loop an admin who must change a temporary password and also set up an authenticator', async () => {
    mockEngine({
      ...signedIn({ id: 7, username: 'a@synquic.in', role: 'brand_admin', brand_id: 2, permissions: [], must_change_password: true, mfa_required: true, mfa_enrolled: false }),
      'POST /api/auth/mfa/enrol': { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/TrueScan:a?secret=JBSWY3DPEHPK3PXP' },
    });
    // From any page, and from the authenticator page itself: the password comes first.
    for (const path of ['/brand/overview', '/mfa-setup', '/change-password']) {
      const view = renderAt(path);
      expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Set up your authenticator' })).toBeNull();
      view.unmount();
    }
  });

  it('scopes brand requests to the brand Godmode is viewing', async () => {
    const fetchMock = mockEngine({
      ...signedIn({ id: 'godmode', username: 'operator', role: 'godmode', brand_id: null, permissions: [] }),
      'GET /api/godmode/brands': [
        { id: 1, name: 'NINEHAWK', sample: true, created_at: '2026-09-02T10:00:00', labels: 3, scans_30d: 39, admins: 0, members: 0, vendors: 0 },
      ],
      'GET /api/brand/overview': emptyOverview,
      'POST /api/godmode/view-as': { ok: true, brand: { id: 1, name: 'NINEHAWK' } },
    });
    renderAt('/godmode/brands');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Open dashboard' }));

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    const overviewCall = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/api/brand/overview'));
    expect(overviewCall).toContain('brand_id=1');
    expect(screen.getByText(/Changes here act on this brand's real data/)).toBeInTheDocument();
  });

  it('lands Godmode on a home page that says what needs a decision', async () => {
    mockEngine({
      ...signedIn({ id: 'godmode', username: 'godmode', role: 'godmode', brand_id: null, permissions: [] }),
      'GET /api/godmode/brands': [
        { id: 1, name: 'Aurelia', sample: false, created_at: '2026-09-02T10:00:00', labels: 120, scans_30d: 40, admins: 0, members: 1, vendors: 1 },
      ],
      'GET /api/godmode/overview': {
        totals: { brands: 1, vendors: 1, labels: 120, scans_30d: 40, people: 2, brands_suspended: 0, vendors_suspended: 0 },
        series: [],
        pending_presses: 1,
        attention: [
          { key: 'presses', tone: 'warn', title: '1 press waiting for your approval', detail: 'A vendor cannot accept print jobs until its press is approved.', to: '/godmode/presses' },
          { key: 'orphans', tone: 'warn', title: '1 organisation with no active admin', detail: 'Nobody can sign in to manage them: Aurelia.', to: '/godmode/brands' },
        ],
      },
    });
    renderAt('/');
    expect(await screen.findByText('1 press waiting for your approval')).toBeInTheDocument();
    expect(screen.getByText('1 organisation with no active admin')).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
    for (const name of ['All brands', 'Printing vendors', 'Print jobs', 'Signals', 'Press approvals', 'People & access', 'Activity log', 'System & security', 'Admin tools']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('PlatformDashboard');
    // The design's top bar: workspace, date and time, and an account menu.
    expect(screen.getByRole('button', { name: /Platform: TrueScan/ })).toBeInTheDocument();
    expect(screen.getByLabelText('Current date and time')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Account menu/ })).toBeInTheDocument();
  });

  it('keeps vendor admins on their own home, with print jobs, presses, team and activity', async () => {
    mockEngine({
      ...signedIn({ id: 9, username: 'jobs@printworks', role: 'vendor_admin', brand_id: null, vendor_id: 4, vendor_name: 'PrintWorks', permissions: [] }),
      'GET /api/vendor/jobs': [],
      'GET /api/vendor/presses': [],
    });
    renderAt('/brand/overview');
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).getByRole('link', { name: 'Print jobs' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Presses' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Team' })).toBeInTheDocument();
    expect(within(nav).getByRole('link', { name: 'Activity' })).toBeInTheDocument();
    expect(within(nav).queryByRole('link', { name: 'Scans' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Printing vendors' })).toBeNull();
  });

  it("gives a vendor operator the jobs but not the team page", async () => {
    mockEngine({
      ...signedIn({ id: 10, username: 'floor@printworks', role: 'vendor_operator', brand_id: null, vendor_id: 4, vendor_name: 'PrintWorks', permissions: [] }),
      'GET /api/vendor/jobs': [],
      'GET /api/vendor/presses': [],
    });
    renderAt('/vendor/team');
    expect(await screen.findByRole('heading', { name: 'Home' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Dashboard sections' });
    expect(within(nav).queryByRole('link', { name: 'Team' })).toBeNull();
    expect(within(nav).queryByRole('link', { name: 'Activity' })).toBeNull();
  });

  it('asks for an authenticator code after the password, for roles that need one', async () => {
    const admin: Account = { id: 3, username: 'admin', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia', mfa_required: true, mfa_enrolled: true };
    const fetchMock = mockEngine({
      'POST /api/auth/login': { mfa_required: true, mfa_token: 'ticket-1' },
      'POST /api/auth/mfa/verify': { token: 'new-session', account: admin },
      'GET /api/brand/overview': emptyOverview,
    });
    renderAt('/sign-in');
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Username'), 'admin');
    await user.type(screen.getByLabelText('Password'), 'a-password-typed-in-test');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Enter your code' })).toBeInTheDocument();
    expect(sessionStorage.getItem('userdashboard.token')).toBeNull();
    await user.type(screen.getByLabelText('Code from your authenticator app'), '123456');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    const verify = fetchMock.mock.calls.find((c) => String(c[0]).includes('/api/auth/mfa/verify'));
    expect(JSON.parse(String((verify?.[1] as RequestInit).body))).toEqual({ mfa_token: 'ticket-1', code: '123456' });
    expect(sessionStorage.getItem('userdashboard.token')).toBe('new-session');
  });

  it('sends an admin who has not set up an authenticator to do so first', async () => {
    mockEngine({
      ...signedIn({ id: 3, username: 'admin', role: 'brand_admin', brand_id: 2, permissions: [], mfa_required: true, mfa_enrolled: false }),
      'POST /api/auth/mfa/enrol': { secret: 'JBSWY3DPEHPK3PXP', otpauth_uri: 'otpauth://totp/TrueScan:admin?secret=JBSWY3DPEHPK3PXP' },
    });
    renderAt('/brand/overview');
    expect(await screen.findByRole('heading', { name: 'Set up your authenticator' })).toBeInTheDocument();
    expect(await screen.findByText('JBSW Y3DP EHPK 3PXP')).toBeInTheDocument();
  });
});
