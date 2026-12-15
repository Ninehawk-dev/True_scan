import { Outlet } from 'react-router-dom';

export function PlainLayout() {
  return (
    <main className="flex flex-1 flex-col">
      <Outlet />
    </main>
  );
}
