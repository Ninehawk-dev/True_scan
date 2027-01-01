import { useEffect, useState } from 'react';
import { useRouteError } from 'react-router-dom';

/** How browsers word a part of the app that could not be fetched. */
const NOT_FETCHED = /dynamically imported module|importing a module script|module script failed|preload/i;

/**
 * Shown when a screen fails to load (the page was left open across an update, or the connection
 * dropped while a part of the app was being fetched) or crashes. Without it the shopper got the
 * router's own technical error page, with no way forward.
 */
export function AppError() {
  const error = useRouteError();
  const [offline, setOffline] = useState(() => !navigator.onLine);
  const [stillOffline, setStillOffline] = useState(false);

  useEffect(() => {
    const update = () => {
      setOffline(!navigator.onLine);
      if (navigator.onLine) setStillOffline(false);
    };
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const notFetched = error instanceof Error && NOT_FETCHED.test(error.message);
  const title = offline ? 'No internet connection' : notFetched ? 'This page did not load' : 'Something went wrong';
  const advice = offline
    ? 'Connect, then tap Try again.'
    : notFetched
      ? 'Your connection may be weak. Tap Try again.'
      : 'Tap Try again. If it happens again, close the page and open it once more.';

  return (
    <main
      role="alert"
      className="mx-auto flex min-h-screen max-w-app flex-col items-center justify-center gap-4 bg-canvas px-6 text-center text-ink"
    >
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="text-sm text-muted">{stillOffline ? 'Still no internet. Connect first, then tap Try again.' : advice}</p>
      <button
        type="button"
        className="min-h-11 rounded-token bg-brass px-6 font-semibold text-brass-ink"
        onClick={() => {
          // Reloading without a connection would replace this page with the browser's own error.
          if (navigator.onLine) window.location.reload();
          else setStillOffline(true);
        }}
      >
        Try again
      </button>
    </main>
  );
}
