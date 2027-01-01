import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { ToastProvider } from '../../components/ui';
import type { BrandSummary, Report } from '../../lib/types';
import UnplacedReports from './UnplacedReports';

const brands = [{ id: 2, name: 'Aurelia' }] as unknown as BrandSummary[];
const report = { id: 9, ref: 'R-00009', issue_type: 'suspicious', product: 'Face serum 30 ml', store: 'Corner shop', notes: null, photos: 2, status: 'new', created_at: '2026-12-30T10:00:00' } as unknown as Report;

function List() {
  const [rows, setRows] = useState([report]);
  return <UnplacedReports reports={rows} brands={brands} onChange={setRows} />;
}

function open(answer: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit = {}) => {
    calls.push({ url: String(input), body: init.body ? JSON.parse(String(init.body)) : null });
    return answer(String(input), init);
  }));
  render(
    <ToastProvider>
      <List />
    </ToastProvider>,
  );
  return { calls, user: userEvent.setup() };
}

it('passes a report on to a brand only after a question, and then takes it off the list', async () => {
  const { calls, user } = open(() => new Response('{}', { status: 200 }));
  await user.selectOptions(screen.getByLabelText('Pass report R-00009 on to a brand'), '2');
  const dialog = await screen.findByRole('dialog', { name: 'Pass this report on to Aurelia?' });
  expect(calls).toHaveLength(0);
  await user.click(within(dialog).getByRole('button', { name: 'Pass it on' }));
  await waitFor(() => expect(screen.queryByText('Face serum 30 ml')).not.toBeInTheDocument());
  expect(calls[0]).toMatchObject({ url: expect.stringContaining('/api/godmode/reports/9'), body: { brand_id: 2 } });
});

it('keeps the report and says why when it could not be passed on', async () => {
  const { user } = open(() => new Response(JSON.stringify({ detail: 'That brand is suspended.' }), { status: 409 }));
  await user.selectOptions(screen.getByLabelText('Pass report R-00009 on to a brand'), '2');
  await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Pass it on' }));
  expect(await screen.findByText('That brand is suspended.')).toBeInTheDocument();
  expect(screen.getByText('Face serum 30 ml')).toBeInTheDocument();
});

it('fetches the photos only when asked for', async () => {
  URL.createObjectURL = vi.fn(() => 'blob:photo');
  URL.revokeObjectURL = vi.fn();
  const { calls, user } = open(() => new Response(new Uint8Array([255, 216]), { status: 200 }));
  expect(calls).toHaveLength(0);
  await user.click(screen.getByRole('button', { name: 'See the 2 photos of report R-00009' }));
  expect(await screen.findAllByRole('img', { name: /From the shopper/ })).toHaveLength(2);
  expect(calls.map((c) => c.url.replace(/^.*reports/, ''))).toEqual(['/9/photos/1', '/9/photos/2']);
});
