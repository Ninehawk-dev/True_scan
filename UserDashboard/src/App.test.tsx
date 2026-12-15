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

  it('scopes brand requests to the brand Godmode is viewing', async () => {
    const fetchMock = mockEngine({
      ...signedIn({ id: 'godmode', username: 'operator', role: 'godmode', brand_id: null, permissions: [] }),
      'GET /api/godmode/brands': [
        { id: 1, name: 'NINEHAWK', sample: true, created_at: '2026-09-02T10:00:00', labels: 3, scans_30d: 39, admins: 0, members: 0, partners: 0 },
      ],
      'GET /api/brand/overview': emptyOverview,
    });
    renderAt('/godmode/brands');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'View as brand' }));

    expect(await screen.findByRole('heading', { name: 'Overview' })).toBeInTheDocument();
    const overviewCall = fetchMock.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/api/brand/overview'));
    expect(overviewCall).toContain('brand_id=1');
    expect(screen.getByText(/Changes here act on this brand's real data/)).toBeInTheDocument();
  });

  it('keeps printing partners on their print jobs', async () => {
    mockEngine({
      ...signedIn({ id: 9, username: 'jobs@printworks', role: 'partner', brand_id: 2, permissions: [], company: 'PrintWorks' }),
      'GET /api/partner/jobs': [],
    });
    renderAt('/brand/overview');
    expect(await screen.findByRole('heading', { name: 'Print jobs' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Scans' })).toBeNull();
  });
});
