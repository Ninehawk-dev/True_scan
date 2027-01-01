import { useEffect } from 'react';

// Which open forms hold typed work that isn't saved yet. One list for the whole app, because the
// menu and the browser itself both need to know before they take the person away.
const unsaved = new Set<symbol>();
let question: ((go: () => void) => void) | null = null;

/** Call from a form with `true` while it holds changes that would be lost by leaving. */
export function useUnsaved(changed: boolean): void {
  useEffect(() => {
    if (!changed) return;
    const key = Symbol('form');
    unsaved.add(key);
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      unsaved.delete(key);
      window.removeEventListener('beforeunload', warn);
    };
  }, [changed]);
}

/** While a file is being built: the browser asks before the page is refreshed or closed. The menu still works. */
export function useBusyPage(busy: boolean): void {
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);
}

export function hasUnsaved(): boolean {
  return unsaved.size > 0;
}

/** Does `go` at once when nothing would be lost; otherwise asks first. */
export function leaveSafely(go: () => void): void {
  if (hasUnsaved() && question) question(go);
  else go();
}

/** The component that shows the question registers itself here. */
export function setLeaveQuestion(ask: ((go: () => void) => void) | null): void {
  question = ask;
}
