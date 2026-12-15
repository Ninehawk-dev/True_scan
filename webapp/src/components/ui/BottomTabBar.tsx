import type { LucideIcon } from 'lucide-react';
import { Ellipsis, History, House, ScanLine } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { cx } from '../../lib/cx';
import { activeTabFor, lastMorePath, rememberMorePath, type TabId } from '../../lib/tabs';

interface Tab {
  id: TabId;
  label: string;
  to: string;
  icon: LucideIcon;
}

export function BottomTabBar() {
  const { pathname } = useLocation();
  const active = activeTabFor(pathname);

  useEffect(() => {
    if (active === 'more') rememberMorePath(pathname);
  }, [active, pathname]);

  // "More" has no screen of its own (spec §3): it returns to the result or
  // product the user last looked at, or History before any scan.
  const moreTo = active === 'more' ? pathname : (lastMorePath() ?? '/history');

  const tabs: Tab[] = [
    { id: 'home', label: 'Home', to: '/', icon: House },
    { id: 'scan', label: 'Scan', to: '/scan', icon: ScanLine },
    { id: 'history', label: 'History', to: '/history', icon: History },
    { id: 'more', label: 'More', to: moreTo, icon: Ellipsis },
  ];

  return (
    <nav
      aria-label="Primary"
      className="sticky bottom-0 z-10 flex border-t border-fill-2 bg-panel pb-[env(safe-area-inset-bottom)]"
    >
      {tabs.map(({ id, label, to, icon: Icon }) => {
        const selected = id === active;
        return (
          <Link
            key={id}
            to={to}
            aria-current={selected ? 'page' : undefined}
            className={cx(
              'flex flex-1 flex-col items-center gap-1 pb-3 pt-2 text-[0.68rem]',
              selected ? 'font-semibold text-ink' : 'text-muted hover:text-ink',
            )}
          >
            <Icon size={20} strokeWidth={selected ? 2.25 : 1.75} aria-hidden="true" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
