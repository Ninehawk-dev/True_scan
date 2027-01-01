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

/** The answer and the product are what "Last check" goes back to; a form opened from them is not. */
const WORTH_KEEPING = /^\/(result|product)\/[^/?]+(\?|$)/;

/** `path` keeps its query: it names which of a label's answers was open. */
export function rememberMorePath(path: string): void {
  if (!WORTH_KEEPING.test(path)) return;
  try {
    sessionStorage.setItem(MORE_PATH_KEY, path);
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
