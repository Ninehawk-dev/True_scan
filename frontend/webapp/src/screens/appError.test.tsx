import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppError } from './AppError';

function Broken({ message }: { message: string }): never {
  throw new Error(message);
}

function show(message: string, online: boolean) {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online);
  const router = createMemoryRouter([{ path: '/', element: <Broken message={message} />, errorElement: <AppError /> }]);
  render(<RouterProvider router={router} />);
}

afterEach(() => vi.restoreAllMocks());

describe('a page that could not be shown', () => {
  it('says the internet is missing, and does not reload into the browser’s own error page', async () => {
    show('Failed to fetch dynamically imported module: x.js', false);
    expect(screen.getByRole('heading', { name: 'No internet connection' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText(/Still no internet/)).toBeInTheDocument();
  });

  it('tells a part that did not load from a fault', () => {
    show('Failed to fetch dynamically imported module: x.js', true);
    expect(screen.getByRole('heading', { name: 'This page did not load' })).toBeInTheDocument();
  });

  it('keeps the general words for anything else', () => {
    show('boom', true);
    expect(screen.getByRole('heading', { name: 'Something went wrong' })).toBeInTheDocument();
  });
});
