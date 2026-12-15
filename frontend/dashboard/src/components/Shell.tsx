import { Fragment, type ReactNode } from 'react';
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
import { ROLE_LABELS } from '../lib/format';
import { useSession } from '../lib/session';
import type { Permission } from '../lib/types';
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
  { to: '/brand/bulk', label: 'Bulk labels & artwork', group: 'Labels', permission: 'labels' },
  { to: '/brand/recalls', label: 'Recalls', group: 'Labels', permission: 'labels' },
  { to: '/brand/warranties', label: 'Warranties', group: 'Customers', permission: 'warranties' },
  { to: '/brand/offers', label: 'Offers & ads', group: 'Customers', permission: 'offers' },
  { to: '/brand/shopper-screen', label: 'Shopper screen', group: 'Customers', permission: 'offers' },
  { to: '/brand/vendors', label: 'Printing vendors', group: 'Manage', adminOnly: true },
  { to: '/brand/team', label: 'Team & access', group: 'Manage', adminOnly: true },
  { to: '/brand/activity', label: 'Activity', group: 'Manage', adminOnly: true },
];

const ICONS: Record<string, ReactNode> = {
  '/brand/overview': <LayoutDashboard size={17} />,
  '/brand/scans': <ScanLine size={17} />,
  '/brand/alerts': <ShieldAlert size={17} />,
  '/brand/products': <Package size={17} />,
  '/brand/bulk': <Layers size={17} />,
  '/brand/recalls': <Undo2 size={17} />,
  '/brand/warranties': <ShieldCheck size={17} />,
  '/brand/offers': <Megaphone size={17} />,
  '/brand/shopper-screen': <Smartphone size={17} />,
  '/brand/vendors': <Factory size={17} />,
  '/brand/team': <Users size={17} />,
  '/brand/activity': <ScrollText size={17} />,
  '/godmode': <LayoutDashboard size={17} />,
  '/godmode/brands': <Building2 size={17} />,
  '/godmode/print-jobs': <FileText size={17} />,
  '/godmode/signals': <Radar size={17} />,
  '/godmode/presses': <BadgeCheck size={17} />,
  '/godmode/activity': <ScrollText size={17} />,
  '/godmode/system': <ServerCog size={17} />,
  '/godmode/vendors': <Factory size={17} />,
  '/godmode/people': <Users size={17} />,
  '/godmode/tools': <Wrench size={17} />,
  '/vendor/home': <LayoutDashboard size={17} />,
  '/vendor/activity': <ScrollText size={17} />,
  '/vendor/jobs': <ClipboardList size={17} />,
  '/vendor/presses': <Printer size={17} />,
  '/vendor/team': <Users size={17} />,
  '/change-password': <KeyRound size={17} />,
};

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

const GODMODE_PAGES: [string, string[]][] = [
  ['/godmode/brands/', ['Organisations', 'Brands', 'Record']],
  ['/godmode/brands', ['Organisations', 'Brands']],
  ['/godmode/vendors/', ['Organisations', 'Printing vendors', 'Record']],
  ['/godmode/vendors', ['Organisations', 'Printing vendors']],
  ['/godmode/print-jobs', ['Operations', 'Print jobs']],
  ['/godmode/signals', ['Operations', 'Signals']],
  ['/godmode/presses', ['Operations', 'Press approvals']],
  ['/godmode/people', ['Security', 'People & access']],
  ['/godmode/activity', ['Security', 'Activity log']],
  ['/godmode/system', ['Security', 'System & security']],
  ['/godmode/tools', ['Tools', 'Admin tools']],
];

/** Where you are on the Godmode side, as a trail: Platform › section › page. */
export function godmodeCrumbs(pathname: string): string[] {
  const hit = GODMODE_PAGES.find(([prefix]) => pathname.startsWith(prefix));
  if (hit) return ['Platform', ...hit[1]];
  if (pathname === '/change-password') return ['Platform', 'Change password'];
  return ['Platform', 'Home'];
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
  if (!account) return null;
  const role = account.role;
  const brandLinks = BRAND_LINKS.filter((link) => (link.adminOnly ? isBrandAdmin : link.permission ? can(link.permission) : true));

  const title =
    role === 'godmode'
      ? viewBrand?.name ?? 'TrueScan'
      : isVendor
        ? account.vendor_name || account.company || account.name || account.username
        : account.brand_name ?? 'Your brand';
  const subtitle =
    role === 'godmode'
      ? viewBrand
        ? 'Viewing as Godmode'
        : 'Godmode · all brands'
      : `${ROLE_LABELS[role]} · ${account.name || account.username}`;

  const who = account.name || account.username;
  const crumbs =
    role === 'godmode' && !viewBrand
      ? godmodeCrumbs(location.pathname)
      : [isVendor ? 'Printing vendor' : 'Brand workspace', title];

  return (
    <div className="app">
      <nav className="side" aria-label="Dashboard sections">
        <div className="logo">
          <BrandMark />
          <span className="wordmark">
            TrueScan<span>.</span>
          </span>
        </div>
        <div className="brandline">
          <span className="workspace-mark" aria-hidden="true">
            <Building2 size={17} />
          </span>
          <div>
            <b>{title}</b>
            <small>{subtitle}</small>
          </div>
        </div>
        {role === 'godmode' ? (
          <>
            <div className="group">Overview</div>
            <Item to="/godmode" end>
              Home
            </Item>
            <div className="group">Organisations</div>
            <Item to="/godmode/brands">Brands</Item>
            <Item to="/godmode/vendors">Printing vendors</Item>
            <div className="group">Operations</div>
            <Item to="/godmode/print-jobs">Print jobs</Item>
            <Item to="/godmode/signals">Signals</Item>
            <Item to="/godmode/presses">Press approvals</Item>
            <div className="group">Security</div>
            <Item to="/godmode/people">People &amp; access</Item>
            <Item to="/godmode/activity">Activity log</Item>
            <Item to="/godmode/system">System &amp; security</Item>
            <div className="group">Tools</div>
            <Item to="/godmode/tools">Admin tools</Item>
          </>
        ) : null}
        {!isVendor && (role !== 'godmode' || viewBrand) ? (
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
            <Item to="/vendor/home">Home</Item>
            <Item to="/vendor/jobs">Print jobs</Item>
            <Item to="/vendor/presses">Presses</Item>
            {isVendorAdmin ? <Item to="/vendor/team">Team</Item> : null}
            {isVendorAdmin ? <Item to="/vendor/activity">Activity</Item> : null}
          </>
        ) : null}
        <div className="spacer" />
        <div className="sep" />
        {role !== 'godmode' ? <Item to="/change-password">Change password</Item> : null}
        <button
          type="button"
          onClick={async () => {
            await signOut();
            navigate('/sign-in', { replace: true });
          }}
        >
          <LogOut size={17} />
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
          <div className="who">
            <span>{who}</span>
            <span className="avatar" style={{ background: '#e4e9f7' }}>
              {initials(who)}
            </span>
          </div>
        </header>
        <main className="main" id="main">
          {role === 'godmode' && viewBrand ? (
            <div className="banner">
              <span>
                Viewing <b>{viewBrand.name}</b> as Godmode. Changes here act on this brand's real data.
              </span>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setViewBrand(null);
                  navigate('/godmode');
                }}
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
