import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ThemeSwitch from '../components/ThemeSwitch';
import { THEME_KEY, applyTheme, readTheme, resolvedTheme, setTheme } from './theme';

function deviceIsDark(dark: boolean) {
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({
      matches: dark && query.includes('dark'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }),
  );
}

describe('theme', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    deviceIsDark(false);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute('data-theme');
  });

  it('follows the device when nothing is saved', () => {
    expect(readTheme()).toBe('system');
    deviceIsDark(true);
    expect(resolvedTheme()).toBe('dark');
    deviceIsDark(false);
    expect(resolvedTheme()).toBe('light');
  });

  it('remembers a chosen theme and puts it on the page', () => {
    setTheme('dark');
    expect(localStorage.getItem(THEME_KEY)).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(readTheme()).toBe('dark');
    expect(resolvedTheme()).toBe('dark');
  });

  it('goes back to following the device when System is chosen', () => {
    setTheme('light');
    setTheme('system');
    expect(localStorage.getItem(THEME_KEY)).toBeNull();
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('ignores a value it does not know', () => {
    localStorage.setItem(THEME_KEY, 'sepia');
    expect(readTheme()).toBe('system');
    applyTheme(readTheme());
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('lets the person switch from the picker, and shows which one is on', async () => {
    const user = userEvent.setup();
    render(<ThemeSwitch />);
    expect(screen.getByRole('button', { name: /System/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: /Dark/ }));
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('button', { name: /Dark/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /System/ })).toHaveAttribute('aria-pressed', 'false');
    await act(async () => {
      setTheme('light');
    });
    expect(screen.getByRole('button', { name: /Light/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
