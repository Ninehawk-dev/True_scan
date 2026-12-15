import { Outlet } from 'react-router-dom';
import { BottomTabBar } from './ui/BottomTabBar';

export function TabLayout() {
  return (
    <>
      <main className="flex flex-1 flex-col">
        <Outlet />
      </main>
      <BottomTabBar />
    </>
  );
}
