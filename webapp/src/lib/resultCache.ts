import { createStore } from './storage';
import type { VerificationResult } from './types';

// Results by code, so /result/:code survives a reload and History can reopen a
// result without re-running verification (which would log another scan).
const store = createStore<Record<string, VerificationResult>>('truescan.results', {});

export function saveResult(result: VerificationResult): void {
  store.write({ ...store.read(), [result.code]: result });
}

export function getResult(code: string): VerificationResult | undefined {
  return store.read()[code];
}

/** The result this device holds for a product, preferring an authentic one. */
export function resultForProduct(productId: string): VerificationResult | undefined {
  const matches = Object.values(store.read()).filter((result) => result.product?.id === productId);
  return matches.find((result) => result.verdict === 'authentic') ?? matches[0];
}
