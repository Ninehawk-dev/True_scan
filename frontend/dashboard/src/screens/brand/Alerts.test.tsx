import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account, Alert } from '../../lib/types';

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
const member: Account = { ...admin, id: 4, username: 'kim@aurelia.test', role: 'brand_member', permissions: ['scans'] };

const flagged: Alert = {
  pattern_id: 23,
  serial: 'CM7-003',
  product: 'Cap Seal',
  scans: 4,
  failed: 2,
  spread_km: null,
  first_seen: '2026-12-22T10:33:18',
  last_seen: '2026-12-22T10:36:14',
  severity: 'high',
  reasons: ['Answered Registered on one scan and Copy suspected on another'],
  status: 'new',
  label_status: 'flagged',
};

function renderAlerts(account: Account, routes: Record<string, Handler | unknown>) {
  sessionStorage.setItem('userdashboard.token', 'test-session');
  const fetchMock = mockEngine({ 'GET /api/auth/me': account, 'GET /api/brand/reports': [], ...routes });
  render(
    <MemoryRouter initialEntries={['/brand/alerts']}>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
  return fetchMock;
}

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

describe('Flagged labels on the Alerts page', () => {
  it('says what shoppers are told about a flagged label', async () => {
    renderAlerts(admin, { 'GET /api/brand/alerts': [flagged] });
    expect(await screen.findByText('CM7-003')).toBeInTheDocument();
    expect(screen.getByText('Flagged')).toBeInTheDocument();
    expect(screen.getByText(/Registered with a copies warning/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Clear flag CM7-003' })).toBeInTheDocument();
  });

  it('blocks a label only after a confirmation, then shows it as blocked', async () => {
    const block = vi.fn((_url: URL, init: RequestInit): unknown => {
      expect(JSON.parse(String(init.body))).toEqual({ action: 'block' });
      return { pattern_id: 23, label_status: 'blocked' };
    });
    renderAlerts(admin, { 'GET /api/brand/alerts': [flagged], 'POST /api/brand/labels/23/action': block });
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: 'Block CM7-003' }));

    const dialog = await screen.findByRole('dialog', { name: 'Block this label?' });
    expect(within(dialog).getByText(/told it was withdrawn/)).toBeInTheDocument();
    expect(block).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Block' }));

    await waitFor(() => expect(block).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Blocked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unblock CM7-003' })).toBeInTheDocument();
  });

  it('offers no label actions to a brand member', async () => {
    renderAlerts(member, { 'GET /api/brand/alerts': [flagged] });
    expect(await screen.findByText('CM7-003')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Block|Clear flag/ })).not.toBeInTheDocument();
  });

  it('says a recalled label is recalled, and leads to the recall instead of a second one', async () => {
    renderAlerts(admin, { 'GET /api/brand/alerts': [{ ...flagged, label_status: 'active', recalled: true }] });
    expect(await screen.findByText('Shoppers see your recall notice')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the recall: CM7-003' })).toHaveAttribute('href', '/brand/recalls');
    expect(screen.queryByText('In use')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Recall its batch|Recall this label/ })).not.toBeInTheDocument();
  });
});
