import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import App from '../../App';
import { ToastProvider } from '../../components/ui';
import { setToken } from '../../lib/api';
import { SessionProvider } from '../../lib/session';
import type { Account, Storefront } from '../../lib/types';

const admin: Account = { id: 3, username: 'boss@aurelia.test', name: 'Boss', role: 'brand_admin', brand_id: 2, permissions: [], brand_name: 'Aurelia' };
const screenOf = (product_name: string): Storefront => ({
  product_name, scope: { kind: 'product' }, scope_label: 'every code of this product', state: 'live',
  show_video: false, show_carousel: false, show_store: true, show_related: false,
  video_url: null, video_id: null, store_url: 'https://shop.example.test', store_label: 'Shop', images: [], related: [],
});

function open() {
  let saved = [screenOf('Honey'), screenOf('Tea')];
  const removed: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input, 'http://engine.test');
    const product = url.searchParams.get('product') ?? '';
    const answers: Record<string, () => unknown> = {
      'GET /api/auth/me': () => admin,
      'GET /api/brand/product-names': () => ['Honey', 'Tea'].map((name) => ({ name, batches: [] })),
      'GET /api/brand/storefronts': () => saved,
      'GET /api/brand/storefront': () => screenOf(product),
      'DELETE /api/brand/storefront': () => {
        removed.push(product);
        saved = saved.filter((s) => s.product_name !== product);
        return { removed: true };
      },
    };
    const answer = answers[`${init.method ?? 'GET'} ${url.pathname}`];
    return new Response(JSON.stringify(answer ? answer() : []), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  sessionStorage.setItem('userdashboard.token', 'test-session');
  render(
    <MemoryRouter initialEntries={['/brand/shopper-screen']}>
      <SessionProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </SessionProvider>
    </MemoryRouter>,
  );
  return removed;
}

afterEach(() => {
  sessionStorage.clear();
  setToken(null);
});

it('shows one set of settings, however many saved lines were opened', async () => {
  const errors = vi.spyOn(console, 'error');
  open();
  const user = userEvent.setup();
  for (const name of ['Honey', 'Tea', 'Honey']) {
    await user.click(await screen.findByRole('button', { name }));
    await screen.findByRole('form', { name: `Settings for ${name}` });
    expect(screen.getAllByRole('form')).toHaveLength(1);
  }
  await user.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('form')).not.toBeInTheDocument();
  expect(errors.mock.calls.filter(([text]) => String(text).includes('same key'))).toEqual([]);
  errors.mockRestore();
});

it('removes a saved line only after a confirmation', async () => {
  const removed = open();
  const user = userEvent.setup();
  await user.click(await screen.findByRole('button', { name: 'Tea' }));
  await user.click(await screen.findByRole('button', { name: 'Remove' }));
  const dialog = await screen.findByRole('dialog', { name: 'Remove this shopper screen?' });
  expect(removed).toEqual([]);
  await user.click(within(dialog).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Tea' })).not.toBeInTheDocument());
  expect(removed).toEqual(['Tea']);
  expect(screen.getByRole('button', { name: 'Honey' })).toBeInTheDocument();
});
