import { useEffect } from 'react';
import './night.css';

/**
 * Marks the document while a night screen is mounted, so the app frame and the tab bar follow it
 * instead of leaving a dark screen in a white frame. Removed again on the way out.
 */
export function useNightShell(): void {
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-night', 'on');
    return () => root.removeAttribute('data-night');
  }, []);
}
