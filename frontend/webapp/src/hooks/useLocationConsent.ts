import { useCallback, useEffect, useRef, useState } from 'react';
import { locationAnswer, locationPermission, locationSupported, skipLocation, startLocationFix } from '../lib/location';

/**
 * checking: asking the browser what it already knows. ask: explain, then let the shopper allow.
 * waiting: the browser's own question is open. help: it did not work, with the way to fix it. ready: go on.
 */
export type ConsentState = 'checking' | 'ask' | 'waiting' | 'help' | 'ready';
export type ConsentFailure = 'denied' | 'timeout' | 'unavailable';

/**
 * The location question, asked again on every scan until the browser has it allowed. The answer holds
 * for the whole scan (its QR page and every photo of it). It is never remembered as "no": the shopper
 * can go on without location, but is asked again next time.
 */
export function useLocationConsent() {
  // With no location on the device there is nothing to ask, so scanning starts at once.
  const [state, setState] = useState<ConsentState>(() => (locationSupported() ? 'checking' : 'ready'));
  const [failure, setFailure] = useState<ConsentFailure | null>(null);
  const [skipped, setSkipped] = useState(false);
  const alive = useRef(true);
  /** Counts the questions asked, so an answer that comes after a skip changes nothing on the screen. */
  const asked = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const skip = useCallback(() => {
    asked.current += 1;
    skipLocation();
    setSkipped(true);
    setState('ready');
  }, []);

  const attempt = useCallback(async () => {
    const question = (asked.current += 1);
    setState('waiting');
    const reading = await startLocationFix();
    if (!alive.current || question !== asked.current) return;
    if (reading.status === 'shared') {
      setFailure(null);
      setSkipped(false);
      setState('ready');
      return;
    }
    setFailure(reading.status === 'declined' ? 'denied' : reading.status === 'timeout' ? 'timeout' : 'unavailable');
    setState('help');
  }, []);

  useEffect(() => {
    if (!locationSupported()) return;
    let active = true;
    void locationPermission().then((permission) => {
      if (!active) return;
      const answer = locationAnswer();
      if (permission === 'granted' || (permission === 'prompt' && answer === 'shared')) {
        void startLocationFix();
        setState('ready');
      } else if (answer === 'skipped') {
        skip();
      } else if (permission === 'denied') {
        // Allow can't open a question the browser has already closed: show how to reopen it.
        setFailure('denied');
        setState('help');
      } else {
        setState('ask');
      }
    });
    return () => {
      active = false;
    };
  }, [skip]);

  // Back from the phone's settings with location now allowed: carry on without another tap.
  useEffect(() => {
    if (state !== 'help') return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void locationPermission().then((permission) => {
        if (permission === 'granted' && alive.current) void attempt();
      });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [state, attempt]);

  return { state, failure, skipped, allow: attempt, retry: attempt, skip };
}
