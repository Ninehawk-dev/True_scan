import { useEffect, useRef, useState, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { collapseTo, hide, resolve, RESOLVE_MS, scan } from './verdictMark';

/** Navigations whose landing has already played, so going Back doesn't replay it. */
const played = new Set<string>();

interface Landing {
  tone: 'ok' | 'bad';
  word: string;
  sub: string;
}

/**
 * Finishes the motion the wait started: the pattern clears, the mark strikes, and it
 * collapses into the badge while the screen comes up behind it. Keyed on the
 * navigation, so every scan lands and a revisited result stays still.
 *
 * `waitingFor` names what is still being asked before the answer may be shown. While it is set the
 * mark goes on sweeping under that line, so nothing is stated that the next second could take back.
 */
export function useVerdictLanding(
  { tone, word, sub }: Landing,
  badge: RefObject<HTMLElement | null>,
  waitingFor?: string,
): { landing: boolean } {
  const location = useLocation();
  const fresh = (location.state as { fresh?: boolean } | null)?.fresh === true;
  const [landing, setLanding] = useState(() => fresh && !played.has(location.key));
  const copy = useRef({ tone, word, sub });
  copy.current = { tone, word, sub };

  useEffect(() => {
    if (!landing) {
      hide();
      return;
    }
    if (waitingFor) {
      scan(waitingFor);
      return;
    }
    played.add(location.key);
    let cancelled = false;
    void resolve(copy.current.tone, copy.current.word, copy.current.sub).then(() => {
      if (cancelled) return;
      setLanding(false);
      void collapseTo(badge.current);
    });
    return () => {
      cancelled = true;
    };
    // Runs once for this navigation: the landing belongs to the arrival, not to re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key, waitingFor]);

  // Apart from the effect above: the mark must not blink when the wait ends and the landing begins.
  useEffect(() => hide, [location.key]);

  return { landing };
}

export { RESOLVE_MS };
