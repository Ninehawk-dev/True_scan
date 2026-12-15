import { useSyncExternalStore } from 'react';

/** What the person picked. "system" means: follow the device. */
export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_KEY = 'userdashboard.theme';

const listeners = new Set<() => void>();

export function readTheme(): ThemeChoice {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return 'system';
  }
}

/** Puts the choice on the page. The stylesheet reads it from <html data-theme>. */
export function applyTheme(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

export function setTheme(choice: ThemeChoice): void {
  try {
    if (choice === 'system') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage blocked: the choice still applies until the page reloads.
  }
  applyTheme(choice);
  listeners.forEach((l) => l());
}

/** Dark or light, after the device default is taken into account. */
export function resolvedTheme(choice: ThemeChoice = readTheme()): 'light' | 'dark' {
  if (choice !== 'system') return choice;
  return typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const media = typeof window !== 'undefined' ? window.matchMedia?.('(prefers-color-scheme: dark)') : undefined;
  media?.addEventListener?.('change', listener);
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.('change', listener);
    window.removeEventListener('storage', listener);
  };
}

/** The current choice, the theme it resolves to, and a setter. Re-renders when either changes. */
export function useTheme(): { choice: ThemeChoice; resolved: 'light' | 'dark'; set(choice: ThemeChoice): void } {
  const choice = useSyncExternalStore(subscribe, readTheme, () => 'system' as ThemeChoice);
  const resolved = useSyncExternalStore(
    subscribe,
    () => resolvedTheme(choice),
    () => 'light' as const,
  );
  return { choice, resolved, set: setTheme };
}
