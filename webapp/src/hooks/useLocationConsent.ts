import { useCallback, useEffect, useState } from 'react';
import { locationConsentSettled, needsLocationConsent, requestLocationPermission, setLocationChoice } from '../lib/location';

export type ConsentState = 'checking' | 'ask' | 'done';

/** The once-per-device location question, as a small state machine. */
export function useLocationConsent() {
  const [state, setState] = useState<ConsentState>(() => (locationConsentSettled() ? 'done' : 'checking'));

  useEffect(() => {
    if (state !== 'checking') return;
    let active = true;
    void needsLocationConsent().then((ask) => {
      if (active) setState(ask ? 'ask' : 'done');
    });
    return () => {
      active = false;
    };
  }, [state]);

  const allow = useCallback(() => {
    requestLocationPermission();
    setState('done');
  }, []);

  const decline = useCallback(() => {
    setLocationChoice('declined');
    setState('done');
  }, []);

  return { state, allow, decline };
}
