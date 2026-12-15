import { useEffect, useRef, useState, type RefObject } from 'react';
import { useLocation } from 'react-router-dom';
import { collapseTo, hide, resolve, RESOLVE_MS } from './verdictMark';

/** Navigations whose landing has already played, so going Back doesn't replay it. */
const played = new Set<string>();

/**
 * Finishes the motion the wait started: the pattern clears, the mark strikes, and it
 * collapses into the badge while the screen comes up behind it. Keyed on the
 * navigation, so every scan lands and a revisited result stays still.
 */
export function useVerdictLanding(
  tone: 'ok' | 'bad',
  word: string,
  sub: string,
  badge: RefObject<HTMLElement | null>,
): { landing: boolean } {
  const location = useLocation();
  const fresh = (location.state as { fresh?: boolean } | null)?.fresh === true;
  const [landing, setLanding] = useState(() => fresh && !played.has(location.key));
  const copy = useRef({ word, sub });
  copy.current = { word, sub };

  useEffect(() => {
    if (!landing) {
      hide();
      return;
    }
    played.add(location.key);
    let cancelled = false;
    void resolve(tone, copy.current.word, copy.current.sub).then(() => {
      if (cancelled) return;
      setLanding(false);
      void collapseTo(badge.current);
    });
    return () => {
      cancelled = true;
      hide();
    };
    // Runs once for this navigation: the landing belongs to the arrival, not to re-renders.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);

  return { landing };
}

export { RESOLVE_MS };
