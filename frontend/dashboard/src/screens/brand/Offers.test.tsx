import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';

const offer = {
  id: 1, brand_id: 2, headline: 'Festive offer', message: null, coupon_code: 'DIWALI10', cta_url: null, starts_on: '2026-01-01', ends_on: '2099-01-01',
  product_names: [], active: true, views: 40, clicks: 10, copies: 1, created_at: '2026-01-01T10:00:00', updated_at: '2026-01-01T10:00:00',
};

afterEach(() => setToken(null));

describe('Offers', () => {
  it('opens an offer and leaves it again, and counts clicks and copied codes in one place', async () => {
    sessionStorage.setItem('userdashboard.token', 'test-session');
    const routes: Record<string, unknown> = {
      '/api/auth/me': { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' },
      '/api/brand/offers': [offer],
      '/api/brand/product-names': [],
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => new Response(JSON.stringify(routes[new URL(input, 'http://engine.test').pathname] ?? []), { status: 200, headers: { 'Content-Type': 'application/json' } })),
    );
    render(
      <MemoryRouter initialEntries={['/brand/offers']}>
        <SessionProvider>
          <ToastProvider>
            <App />
          </ToastProvider>
        </SessionProvider>
      </MemoryRouter>,
    );
    const row = await screen.findByRole('button', { name: 'Festive offer' });
    expect(row.closest('tr')).toHaveTextContent(/10 clicks.*1 code copied/);
    await userEvent.click(row);
    expect(await screen.findByRole('heading', { name: 'Edit offer' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Edit offer' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your offers' })).toBeInTheDocument();
  });
});
