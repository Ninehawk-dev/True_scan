import { Fragment, useEffect, useRef, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  Building2,
  ChevronRight,
  ClipboardList,
  Factory,
  FileText,
  KeyRound,
  Layers,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Package,
  Printer,
  Radar,
  ScanLine,
  ScrollText,
  ServerCog,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Undo2,
  Users,
  Wrench,
} from 'lucide-react';
import { useSession } from '../lib/session';
import type { Permission } from '../lib/types';
import { leaveSafely } from '../lib/unsaved';
import { Clock, UserMenu, WorkspacePill } from './TopBar';
import { BrandMark } from './ui';

export interface BrandLink {
  to: string;
  label: string;
  permission?: Permission;
  adminOnly?: boolean;
  group: string;
}

export const BRAND_LINKS: BrandLink[] = [
  { to: '/brand/overview', label: 'Overview', group: 'Monitor', permission: 'scans' },
  { to: '/brand/scans', label: 'Scans', group: 'Monitor', permission: 'scans' },
  { to: '/brand/alerts', label: 'Alerts & reports', group: 'Monitor', permission: 'scans' },
  { to: '/brand/products', label: 'Products & labels', group: 'Labels', permission: 'labels' },
  { to: '/brand/bulk', label: 'Print jobs & artwork', group: 'Labels', permission: 'labels' },
  { to: '/brand/recalls', label: 'Recalls', group: 'Labels', permission: 'labels' },
  { to: '/brand/warranties', label: 'Warranties', group: 'Customers', permission: 'warranties' },
  { to: '/brand/offers', label: 'Offers & ads', group: 'Customers', permission: 'offers' },
  { to: '/brand/shopper-screen', label: 'Shopper screen', group: 'Customers', permission: 'offers' },
  { to: '/brand/vendors', label: 'Printing vendors', group: 'Manage', adminOnly: true },
  { to: '/brand/team', label: 'Team & access', group: 'Manage', adminOnly: true },
  { to: '/brand/activity', label: 'Activity', group: 'Manage', adminOnly: true },
];

const VENDOR_LINKS: { to: string; label: string; adminOnly?: boolean }[] = [
  { to: '/vendor/home', label: 'Home' },
  { to: '/vendor/jobs', label: 'Print jobs' },
  { to: '/vendor/presses', label: 'Presses' },
  { to: '/vendor/team', label: 'Team', adminOnly: true },
  { to: '/vendor/activity', label: 'Activity', adminOnly: true },
];

const ICONS: Record<string, ReactNode> = {
  '/brand/overview': <LayoutDashboard size={18} />,
  '/brand/scans': <ScanLine size={18} />,
  '/brand/alerts': <ShieldAlert size={18} />,
  '/brand/products': <Package size={18} />,
  '/brand/bulk': <Layers size={18} />,
  '/brand/recalls': <Undo2 size={18} />,
  '/brand/warranties': <ShieldCheck size={18} />,
  '/brand/offers': <Megaphone size={18} />,
  '/brand/shopper-screen': <Smartphone size={18} />,
  '/brand/vendors': <Factory size={18} />,
  '/brand/team': <Users size={18} />,
  '/brand/activity': <ScrollText size={18} />,
  '/godmode': <LayoutDashboard size={18} />,
  '/godmode/brands': <Building2 size={18} />,
  '/godmode/print-jobs': <FileText size={18} />,
  '/godmode/signals': <Radar size={18} />,
  '/godmode/presses': <BadgeCheck size={18} />,
  '/godmode/activity': <ScrollText size={18} />,
  '/godmode/system': <ServerCog size={18} />,
  '/godmode/vendors': <Printer size={18} />,
  '/godmode/people': <Users size={18} />,
  '/godmode/tools': <Wrench size={18} />,
  '/vendor/home': <LayoutDashboard size={18} />,
  '/vendor/activity': <ScrollText size={18} />,
  '/vendor/jobs': <ClipboardList size={18} />,
  '/vendor/presses': <Printer size={18} />,
  '/vendor/team': <Users size={18} />,
  '/change-password': <KeyRound size={18} />,
};

const GODMODE_PAGES: [string, string[]][] = [
  ['/godmode/brands/', ['Organisations', 'Brands', 'Record']],
  ['/godmode/brands', ['Organisations', 'Brands']],
  ['/godmode/vendors/', ['Organisations', 'Printing vendors', 'Record']],
  ['/godmode/vendors', ['Organisations', 'Printing vendors']],
  ['/godmode/print-jobs', ['Operations', 'Print jobs']],
  ['/godmode/signals', ['Operations', 'Signals']],
  ['/godmode/presses', ['Operations', 'Press approvals']],
  ['/godmode/people', ['Management', 'People & access']],
  ['/godmode/activity', ['Management', 'Activity log']],
  ['/godmode/system', ['Management', 'System & security']],
  ['/godmode/tools', ['Management', 'Admin tools']],
];

/** Where you are on the Godmode side, as a trail: Platform › section › page. */
export function godmodeCrumbs(pathname: string): string[] {
  const hit = GODMODE_PAGES.find(([prefix]) => pathname.startsWith(prefix));
  if (hit) return ['Platform', ...hit[1]];
  if (pathname === '/change-password') return ['Platform', 'Change password'];
  return ['Platform', 'Dashboard'];
}

function Item({ to, children, end }: { to: string; children: ReactNode; end?: boolean }) {
  return (
    <NavLink to={to} end={end}>
      {ICONS[to] ?? null}
      <span>{children}</span>
    </NavLink>
  );
}

export default function Shell() {
  const { account, viewBrand, setViewBrand, signOut, can, isBrandAdmin, isVendor, isVendorAdmin } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const side = useRef<HTMLElement>(null);
  // On a phone the menu is one row that scrolls sideways: bring the chosen page into it.
  useEffect(() => {
    const bar = side.current;
    const chosen = bar?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!bar || !chosen) return;
    if (bar.scrollWidth > bar.clientWidth) bar.scrollLeft = chosen.offsetLeft - (bar.clientWidth - chosen.offsetWidth) / 2;
    // And on a low screen the long platform menu scrolls down to it.
    const below = chosen.offsetTop + chosen.offsetHeight - (bar.scrollTop + bar.clientHeight);
    if (bar.scrollHeight > bar.clientHeight && (below > 0 || chosen.offsetTop < bar.scrollTop)) bar.scrollTop = chosen.offsetTop - bar.clientHeight / 2;
  }, [location.pathname]);
  if (!account) return null;
  const role = account.role;
  const brandLinks = BRAND_LINKS.filter((link) => (link.adminOnly ? isBrandAdmin : link.permission ? can(link.permission) : true));
  const vendorLinks = VENDOR_LINKS.filter((link) => (link.adminOnly ? isVendorAdmin : true));

  /** The page you are on, named the way the sidebar names it. */
  const here = (links: { to: string; label: string }[]) => links.find((l) => location.pathname.startsWith(l.to))?.label;
  // The address decides, not whether a brand happens to be open: platform pages stay platform pages.
  const inBrand = location.pathname.startsWith('/brand');
  const crumbs =
    role === 'godmode' && !inBrand
      ? godmodeCrumbs(location.pathname)
      : [
          isVendor ? 'Printing vendor' : 'Brand workspace',
          location.pathname === '/change-password' ? 'Change password' : (here(isVendor ? vendorLinks : brandLinks) ?? 'Home'),
        ];

  const leave = () =>
    leaveSafely(() => {
      void signOut().then(() => navigate('/sign-in', { replace: true }));
    });

  return (
    <div className="app">
      <nav className="side" aria-label="Dashboard sections" ref={side}>
        <div className="logo">
          <BrandMark />
          <span className="wordmark">
            TrueScan
            <small>Product Identity Platform</small>
          </span>
        </div>
        {role === 'godmode' ? (
          <>
            <div className="group">Platform</div>
            <Item to="/godmode" end>
              Dashboard
            </Item>
            <Item to="/godmode/brands">All brands</Item>
            <Item to="/godmode/vendors">Printing vendors</Item>
            <div className="group">Operations</div>
            <Item to="/godmode/print-jobs">Print jobs</Item>
            <Item to="/godmode/signals">Signals</Item>
            <Item to="/godmode/presses">Press approvals</Item>
            <div className="group">Management</div>
            <Item to="/godmode/people">People &amp; access</Item>
            <Item to="/godmode/activity">Activity log</Item>
            <Item to="/godmode/system">System &amp; security</Item>
            <Item to="/godmode/tools">Admin tools</Item>
          </>
        ) : null}
        {!isVendor && (role !== 'godmode' || (viewBrand && inBrand)) ? (
          <>
            {role === 'godmode' ? <div className="group">{viewBrand?.name}</div> : null}
            {brandLinks.map((link, i) => (
              <Fragment key={link.to}>
                {brandLinks[i - 1]?.group !== link.group ? <div className="group">{link.group}</div> : null}
                <Item to={link.to}>{link.label}</Item>
              </Fragment>
            ))}
          </>
        ) : null}
        {isVendor ? (
          <>
            <div className="group">Printing</div>
            {vendorLinks.map((link) => (
              <Item key={link.to} to={link.to}>
                {link.label}
              </Item>
            ))}
          </>
        ) : null}
        <div className="spacer" />
        <div className="sep" />
        {role !== 'godmode' ? <Item to="/change-password">Change password</Item> : null}
        <button type="button" onClick={leave}>
          <LogOut size={18} />
          Sign out
        </button>
      </nav>
      <div className="desk">
        <header className="topbar">
          <nav className="crumbs" aria-label="Breadcrumb" data-path={location.pathname}>
            {crumbs.map((c, i) => (
              <Fragment key={`${i}-${c}`}>
                {i > 0 ? <ChevronRight size={14} aria-hidden="true" /> : null}
                {i === crumbs.length - 1 ? <strong aria-current="page">{c}</strong> : <span>{c}</span>}
              </Fragment>
            ))}
          </nav>
          <div className="top-right">
            <WorkspacePill />
            <Clock />
            <UserMenu onSignOut={leave} />
          </div>
        </header>
        <main className="main" id="main">
          {role === 'godmode' && viewBrand && inBrand ? (
            <div className="banner">
              <span>
                Viewing <b>{viewBrand.name}</b> as Godmode. Changes here act on this brand's real data.
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() =>
                  leaveSafely(() => {
                    setViewBrand(null);
                    navigate('/godmode/brands');
                  })
                }
              >
                Back to all brands
              </button>
            </div>
          ) : null}
          <Outlet />
        </main>
      </div>
    </div>
  );
}
