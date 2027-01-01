import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import type { PrintJob } from '../lib/types';
import { useUnsaved } from '../lib/unsaved';
import PasswordInput from './PasswordInput';
import { PrintFiles } from './PrintFiles';
import RowMenu from './RowMenu';
import UnsavedGuard from './UnsavedGuard';
import { ToastProvider } from './ui';

describe('RowMenu', () => {
  it('works with the keyboard alone and gives the cursor back', async () => {
    const pick = vi.fn();
    render(<RowMenu label="Actions" items={[{ label: 'Edit', onSelect: vi.fn() }, { label: 'Locked', onSelect: vi.fn(), disabled: true }, { label: 'Remove', onSelect: pick }]} />);
    const user = userEvent.setup();
    const button = screen.getByRole('button', { name: 'Actions' });
    button.focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Remove' })).toHaveFocus();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}{ArrowUp}{Enter}');
    expect(pick).toHaveBeenCalledOnce();
  });
});

describe('PasswordInput', () => {
  it('can be read back', async () => {
    function Box() {
      const [value, setValue] = useState('');
      return (
        <>
          <label htmlFor="pw">Password</label>
          <PasswordInput id="pw" autoComplete="current-password" value={value} onChange={setValue} />
        </>
      );
    }
    render(<Box />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Password'), 'sesame');
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Show' }));
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'text');
    expect(screen.getByLabelText('Password')).toHaveValue('sesame');
  });
});

describe('UnsavedGuard', () => {
  function Form() {
    const [text, setText] = useState('');
    useUnsaved(text !== '');
    return <input aria-label="Note" value={text} onChange={(e) => setText(e.target.value)} />;
  }
  function open() {
    render(
      <MemoryRouter initialEntries={['/form']}>
        <UnsavedGuard />
        <Link to="/other">Other page</Link>
        <Routes>
          <Route path="/form" element={<Form />} />
          <Route path="/other" element={<p>Arrived</p>} />
        </Routes>
      </MemoryRouter>,
    );
    return userEvent.setup();
  }

  it('asks once before typed work is lost, and stays when asked to', async () => {
    const user = open();
    await user.type(screen.getByLabelText('Note'), 'half');
    await user.click(screen.getByRole('link', { name: 'Other page' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stay here' }));
    expect(screen.getByLabelText('Note')).toHaveValue('half');
    await user.click(screen.getByRole('link', { name: 'Other page' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Leave' }));
    expect(await screen.findByText('Arrived')).toBeInTheDocument();
  });

  it('does not ask when nothing was typed', async () => {
    const user = open();
    await user.click(screen.getByRole('link', { name: 'Other page' }));
    expect(await screen.findByText('Arrived')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('PrintFiles', () => {
  const files = [0, 1].map((index) => ({ index, from_serial: `A${index}01`, to_serial: `A${index}50`, units: 50 }));
  const job = (over: object = {}) =>
    ({ id: 7, name: 'July run', quantity: 100, per_file: 50, status: 'accepted', files, downloads: [], prints: { width_mm: 45, height_mm: 26, pages: 1, code_page: 0, per_sheet: 12, paper: 'A4' }, ...over }) as unknown as PrintJob;

  it('gets every file with one button and says what each page is', async () => {
    const all = vi.fn(async () => undefined);
    render(
      <ToastProvider>
        <PrintFiles job={job()} lead download={vi.fn()} downloadAll={all} />
      </ToastProvider>,
    );
    expect(screen.getByText(/one sheet of 12 labels/)).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Download all 2 files' }));
    await waitFor(() => expect(all).toHaveBeenCalledOnce());
    expect(await screen.findByText('All 2 print files downloaded')).toBeInTheDocument();
  });

  it('leads to the file that is still missing once another one is out', async () => {
    const download = vi.fn(async () => undefined);
    render(
      <ToastProvider>
        <PrintFiles job={job({ downloads: [{ file: 0 }] })} lead download={download} downloadAll={vi.fn()} />
      </ToastProvider>,
    );
    const next = screen.getByRole('button', { name: 'Download file 2' });
    expect(next).toHaveClass('primary');
    expect(screen.getByRole('button', { name: 'Download all 2 files' })).not.toHaveClass('primary');
    await userEvent.setup().click(next);
    expect(download).toHaveBeenCalledWith(1);
  });

  it('downloads nothing while something has to be put right first, and says what', () => {
    render(
      <ToastProvider>
        <PrintFiles job={job({ files: files.slice(0, 1) })} blocked="Save the placement first." download={vi.fn()} />
      </ToastProvider>,
    );
    expect(screen.getByText('Save the placement first.')).toBeInTheDocument();
    for (const button of screen.getAllByRole('button', { name: /^Download/ })) expect(button).toBeDisabled();
  });
});
