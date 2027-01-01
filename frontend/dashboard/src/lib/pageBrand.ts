import type { ViewBrand } from './session';

// Kept beside the router's own entry in the browser's history, so it costs no extra page change.
const held = (): Record<string, unknown> | null => {
  const state: unknown = window.history.state;
  return state && typeof state === 'object' && 'idx' in state ? (state as Record<string, unknown>) : null;
};

/** The brand this page of the history was opened for, when one was noted. */
export function brandOfThisPage(): ViewBrand | null {
  const brand = held()?.brand as ViewBrand | undefined;
  return brand && typeof brand.id === 'number' && typeof brand.name === 'string' ? brand : null;
}

export function noteBrandOfThisPage(brand: ViewBrand): void {
  const state = held();
  if (state) window.history.replaceState({ ...state, brand: { id: brand.id, name: brand.name } }, '');
}
