/**
 * Shown when a screen fails to load (the page was left open across an update, or the connection
 * dropped while a part of the app was being fetched) or crashes. Without it the shopper got the
 * router's own technical error page, with no way forward.
 */
export function AppError() {
  return (
    <main
      role="alert"
      className="mx-auto flex min-h-screen max-w-app flex-col items-center justify-center gap-4 bg-canvas px-6 text-center text-ink"
    >
      <h1 className="text-xl font-semibold">Something went wrong</h1>
      <p className="text-sm text-muted">Reload the page to try again.</p>
      <button
        type="button"
        className="min-h-11 rounded-token bg-brass px-6 font-semibold text-brass-ink"
        onClick={() => window.location.reload()}
      >
        Reload
      </button>
    </main>
  );
}
