import { useCallback, useEffect, useState } from 'react';
import { lookupRecall, type Recall } from '../services/recallService';

export type RecallState =
  | { status: 'checking' }
  | { status: 'none' }
  | { status: 'found'; recall: Recall }
  | { status: 'failed' };

/** Looks up a recall for a verified label. A failure is reported, never swallowed: missing a
 *  safety notice matters more than a tidy screen. */
export function useRecall(code: string | undefined): { state: RecallState; retry: () => void } {
  const [state, setState] = useState<RecallState>({ status: 'checking' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!code) {
      setState({ status: 'none' });
      return;
    }
    let cancelled = false;
    setState({ status: 'checking' });
    lookupRecall(code)
      .then((recall) => {
        if (cancelled) return;
        setState(recall ? { status: 'found', recall } : { status: 'none' });
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'failed' });
      });
    return () => {
      cancelled = true;
    };
  }, [code, attempt]);

  return { state, retry: useCallback(() => setAttempt((n) => n + 1), []) };
}
