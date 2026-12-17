import type { ResultState, VerificationResult, Verdict } from './types';

/**
 * Older versions of this app saved a positive result as `authentic` and had no `state`. Scans already
 * on a shopper's phone still read that way, so they are brought up to date when read back.
 */
function upgradeVerdict(verdict: string): Verdict {
  return verdict === 'authentic' || verdict === 'registered' ? 'registered' : verdict === 'not_found' ? 'not_found' : 'suspicious';
}

export function isRegisteredVerdict(verdict: string): boolean {
  return upgradeVerdict(verdict) === 'registered';
}

export function upgradeResult(saved: VerificationResult): VerificationResult {
  const verdict = upgradeVerdict(saved.verdict);
  const state: ResultState =
    saved.state ?? (verdict === 'registered' ? 'registered' : verdict === 'not_found' ? 'not_registered' : 'not_confirmed');
  return { ...saved, verdict, state };
}
