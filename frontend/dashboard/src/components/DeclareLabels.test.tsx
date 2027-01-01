import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Outcome } from '../lib/types';
import DeclareLabels, { type DeclarableJob, type DeclareBody } from './DeclareLabels';
import { ToastProvider } from './ui';

const ALL: Outcome[] = ['printed_ok', 'rejected', 'voided', 'unused_returned'];
const counts = (pending: number) => ({ assigned: 200, pending, printed_ok: 200 - pending, rejected: 0, voided: 0, unused_returned: 0, unaccounted: 0 });
const job = (over: Partial<DeclarableJob> = {}): DeclarableJob => ({
  quantity: 200, first_serial: 'DB0001', last_serial: 'DB0200', counts: counts(200),
  files: [
    { index: 0, from_serial: 'DB0001', to_serial: 'DB0100', units: 100 },
    { index: 1, from_serial: 'DB0101', to_serial: 'DB0200', units: 100 },
  ],
  downloads: [0, 1].map((file) => ({ file })) as unknown as DeclarableJob['downloads'],
  declarations: [],
  ...over,
});

function show(over: Partial<DeclarableJob> = {}, allowed = ALL, send = vi.fn(async (_body: DeclareBody) => ({ counts: counts(0) }))) {
  const onDone = vi.fn();
  render(
    <ToastProvider>
      <DeclareLabels job={job(over)} allowed={allowed} send={send} onDone={onDone} />
    </ToastProvider>,
  );
  return { send, onDone, user: userEvent.setup() };
}

describe('DeclareLabels', () => {
  it('reports one spoiled label from its number alone, and asks before it does', async () => {
    const { send, onDone, user } = show();
    await user.click(screen.getByRole('button', { name: 'Some were spoiled or not used' }));
    await user.type(screen.getByLabelText('First serial'), '27');
    await user.click(screen.getByRole('button', { name: /^Reject/ }));
    expect(await screen.findByText('Say what went wrong, in a few words.')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Reason'), 'Ink smear');
    await user.click(screen.getByRole('button', { name: /^Reject/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Reject 1 label?' });
    expect(within(dialog).getByText('DB0027')).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Reject 1 label' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(send).toHaveBeenCalledWith({ from_serial: 'DB0027', to_serial: 'DB0027', outcome: 'rejected', reason: 'Ink smear', reference: null });
  });

  it('declares the rest around a spoiled label, one request for each stretch', async () => {
    const declarations = [{ from_serial: 'DB0027', to_serial: 'DB0027' }] as unknown as DeclarableJob['declarations'];
    const { send, user } = show({ counts: counts(199), declarations });
    await user.click(screen.getByRole('button', { name: 'The other 199 printed OK' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, 199 labels printed OK' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls.map(([b]) => [b.from_serial, b.to_serial])).toEqual([['DB0001', 'DB0026'], ['DB0028', 'DB0200']]);
  });

  it('offers only the labels of files that were downloaded', () => {
    show({ downloads: [{ file: 0 }] as unknown as DeclarableJob['downloads'] });
    expect(screen.getByRole('button', { name: 'These 100 printed OK' })).toBeInTheDocument();
    expect(screen.getByText(/Print file 2/)).toBeInTheDocument();
  });

  it('keeps the question open and says why when the server refuses', async () => {
    const send = vi.fn(async (_body: DeclareBody): Promise<never> => {
      throw new Error('Some of these labels are already declared.');
    });
    const { user } = show({}, ALL, send);
    await user.click(screen.getByRole('button', { name: 'All 200 printed OK' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, 200 labels printed OK' }));
    expect(await within(screen.getByRole('dialog')).findByText('Some of these labels are already declared.')).toBeInTheDocument();
  });

  it('gives an operator only the two outcomes they may report', () => {
    show({}, ['rejected', 'voided']);
    expect(screen.queryByRole('button', { name: /printed OK/ })).not.toBeInTheDocument();
    expect(within(screen.getByLabelText('What happened')).getAllByRole('option')).toHaveLength(2);
  });

  it('moves the keyboard to the form, and to the heading once it is done', async () => {
    const { user } = show();
    await user.click(screen.getByRole('button', { name: 'Some were spoiled or not used' }));
    expect(screen.getByLabelText('What happened')).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Declare what was printed' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'All 200 printed OK' }));
    await user.click(await screen.findByRole('button', { name: 'Yes, 200 labels printed OK' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Declare what was printed' })).toHaveFocus());
  });
});
