import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';

const label = (id: number, label_status: string) => ({
  id, serial: `FS-0${id}`, product: 'Face Serum', batch_no: 'B1', created_at: '2026-12-01T10:00:00', scans: 0, last_scan: null, label_status,
});

afterEach(() => setToken(null));

describe('Products: the labels', () => {
  it('marks the labels shoppers get another answer for, and offers no file of one that is switched off', async () => {
    sessionStorage.setItem('userdashboard.token', 'test-session');
    const routes: Record<string, unknown> = {
      '/api/auth/me': { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' },
      '/api/brand/labels': [label(1, 'active'), label(2, 'blocked'), label(3, 'withdrawn')],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => new Response(JSON.stringify(routes[new URL(input, 'http://engine.test').pathname] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    );
    render(
      <MemoryRouter initialEntries={['/brand/products']}>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </MemoryRouter>,
    );
    const row = async (serial: string) => within((await screen.findByText(serial)).closest('tr') as HTMLElement);
    expect((await row('FS-01')).queryByText('In use')).not.toBeInTheDocument();
    expect((await row('FS-02')).getByText('Blocked')).toBeInTheDocument();
    expect((await row('FS-02')).getByRole('button', { name: 'Label PDF of FS-02' })).toBeInTheDocument();
    expect((await row('FS-03')).getByText('Withdrawn')).toBeInTheDocument();
    expect((await row('FS-03')).queryByRole('button', { name: 'Label PDF of FS-03' })).not.toBeInTheDocument();
  });
});
