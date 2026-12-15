import { Outlet } from 'react-router-dom';

/** Mobile-width frame: full-bleed on phones, a centred 420px column on desktop. */
export function AppShell() {
  return (
    <div className="flex min-h-dvh justify-center">
      {/* The app column is the page itself; `panel` is kept for surfaces raised off it. */}
      <div data-app-shell className="flex min-h-dvh w-full max-w-app flex-col bg-canvas sm:border-x sm:border-line sm:shadow-lg">
        <Outlet />
      </div>
    </div>
  );
}
