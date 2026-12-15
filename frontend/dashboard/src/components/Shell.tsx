import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { ROLE_LABELS } from '../lib/format';
import { useSession } from '../lib/session';
import type { Permission } from '../lib/types';

export interface BrandLink {
  to: string;
  label: string;
  permission?: Permission;
  adminOnly?: boolean;
}

export const BRAND_LINKS: BrandLink[] = [
  { to: '/brand/overview', label: 'Overview', permission: 'scans' },
  { to: '/brand/scans', label: 'Scans', permission: 'scans' },
  { to: '/brand/alerts', label: 'Alerts & reports', permission: 'scans' },
  { to: '/brand/products', label: 'Products & labels', permission: 'labels' },
  { to: '/brand/bulk', label: 'Bulk labels & artwork', permission: 'labels' },
  { to: '/brand/recalls', label: 'Recalls', permission: 'labels' },
  { to: '/brand/warranties', label: 'Warranties', permission: 'warranties' },
  { to: '/brand/offers', label: 'Offers & ads', permission: 'offers' },
  { to: '/brand/shopper-screen', label: 'Shopper screen', permission: 'offers' },
  { to: '/brand/vendors', label: 'Printing vendors', adminOnly: true },
  { to: '/brand/team', label: 'Team & access', adminOnly: true },
];

export default function Shell() {
  const { account, viewBrand, setViewBrand, signOut, can, isBrandAdmin, isVendor, isVendorAdmin } = useSession();
  const navigate = useNavigate();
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

  return (
    <div className="app">
      <nav className="side" aria-label="Dashboard sections">
        <div className="brandline">
          <b>{title}</b>
          <span className="small muted">{subtitle}</span>
        </div>
        {role === 'godmode' ? (
          <>
            <div className="group">Godmode</div>
            <NavLink to="/godmode/brands">All brands</NavLink>
            <NavLink to="/godmode/vendors">Printing vendors</NavLink>
            <NavLink to="/godmode/people">People &amp; access</NavLink>
            <NavLink to="/godmode/tools">Admin tools</NavLink>
          </>
        ) : null}
        {!isVendor && (role !== 'godmode' || viewBrand) ? (
          <>
            {role === 'godmode' ? <div className="group">{viewBrand?.name}</div> : null}
            {brandLinks.map((link) => (
              <NavLink key={link.to} to={link.to}>
                {link.label}
              </NavLink>
            ))}
          </>
        ) : null}
        {isVendor ? (
          <>
            <NavLink to="/vendor/jobs">Print jobs</NavLink>
            <NavLink to="/vendor/presses">Presses</NavLink>
            {isVendorAdmin ? <NavLink to="/vendor/team">Team</NavLink> : null}
          </>
        ) : null}
        <div className="spacer" />
        <div className="sep" />
        {role !== 'godmode' ? <NavLink to="/change-password">Change password</NavLink> : null}
        <button
          type="button"
          onClick={async () => {
            await signOut();
            navigate('/sign-in', { replace: true });
          }}
        >
          Sign out
        </button>
      </nav>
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
                navigate('/godmode/brands');
              }}
            >
              Back to all brands
            </button>
          </div>
        ) : null}
        <Outlet />
      </main>
    </div>
  );
}
