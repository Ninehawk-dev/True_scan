import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ReportInput } from '../lib/types';
import { createMockVerificationService } from '../services/verificationService';
import { renderApp } from '../test/renderApp';

const photo = (name: string) => new File([name], name, { type: 'image/jpeg' });

function show(path: string, photosKept = 0, toBrand?: boolean) {
  const submitReport = vi.fn((_input: ReportInput) => Promise.resolve({ ref: 'TS-RP-7', photosKept, toBrand }));
  renderApp(path, { ...createMockVerificationService({ delayMs: 0 }), submitReport });
  return submitReport;
}

describe('reporting a product', () => {
  it.each(['/report', '/report?code=unread-12', '/report?code=unregistered-9'])(
    'asks which product it is when the code names none, and says who reads it: %s',
    async (path) => {
      const submitReport = show(path);
      expect(screen.getByText(/Your report goes to the TrueScan team/)).toBeInTheDocument();
      expect(screen.queryByText(/UNREAD|UNREGISTERED/)).toBeNull();
      await userEvent.type(screen.getByLabelText('Which product and brand is it?'), 'Blue syrup, Acme');
      await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));
      expect(await screen.findByText('The TrueScan team will read it.')).toBeInTheDocument();
      expect(screen.getByText('TS-RP-7')).toBeInTheDocument();
      expect(submitReport.mock.calls[0]?.[0]).toMatchObject({ product: 'Blue syrup, Acme', issueType: 'Code failed' });
    },
  );

  it('goes to the brand when the code is known', async () => {
    const submitReport = show('/report?code=AC0001');
    expect(screen.getByText(/Your report goes to the brand/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Which product and brand is it?')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('The brand will read it.')).toBeInTheDocument();
    expect(submitReport.mock.calls[0]?.[0]).toMatchObject({ code: 'AC0001', product: undefined });
  });

  it('says who reads it from the answer of the server, not from how the code looks', async () => {
    show('/report?code=AC0001', 0, false);
    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText('The TrueScan team will read it.')).toBeInTheDocument();
  });

  it('lists the photos, keeps three, lets one be removed, and says when some did not arrive', async () => {
    const submitReport = show('/report?code=AC0001', 1);
    const input = screen.getByLabelText(/Photos of the product and the code/);
    await userEvent.upload(input, [photo('1.jpg'), photo('2.jpg'), photo('3.jpg'), photo('4.jpg')]);
    expect(screen.getByRole('status')).toHaveTextContent('Only 3 photos fit');
    expect(screen.queryByText('4.jpg')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Remove 2.jpg' }));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByText(/One photo could not be added/)).toBeInTheDocument();
    expect(submitReport.mock.calls[0]?.[0].photos?.map((file) => file.name)).toEqual(['1.jpg', '3.jpg']);
  });

  it('starts with "Looks copied" when the answer was that it may be a copy', async () => {
    const submitReport = show('/report?code=AC0001&issue=copied');
    await userEvent.click(screen.getByRole('button', { name: 'Submit report' }));
    await screen.findByText('TS-RP-7');
    expect(submitReport.mock.calls[0]?.[0]).toMatchObject({ issueType: 'Looks copied' });
  });
});
