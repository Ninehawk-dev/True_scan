export type TabId = 'home' | 'scan' | 'history' | 'more';

/** Which bottom tab a route belongs to (spec §3); null for screens without the tab bar. */
export function activeTabFor(pathname: string): TabId | null {
  if (pathname === '/') return 'home';
  if (pathname === '/scan' || pathname.startsWith('/scan/') || pathname.startsWith('/verify/')) return 'scan';
  if (pathname === '/history') return 'history';
  if (pathname.startsWith('/result/') || pathname.startsWith('/product/')) return 'more';
  return null;
}

const MORE_PATH_KEY = 'truescan.moreTabPath';

export function rememberMorePath(pathname: string): void {
  try {
    sessionStorage.setItem(MORE_PATH_KEY, pathname);
  } catch {
    // Storage unavailable (private mode): More falls back to History.
  }
}

export function lastMorePath(): string | null {
  try {
    return sessionStorage.getItem(MORE_PATH_KEY);
  } catch {
    return null;
  }
}
