import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Building2, CalendarClock, ChevronDown, KeyRound, Layers, LogOut } from 'lucide-react';
import { request } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { ROLE_LABELS } from '../lib/format';
import { useSession } from '../lib/session';
import type { BrandSummary } from '../lib/types';
import { leaveSafely } from '../lib/unsaved';
import { useOpenBrand } from '../screens/godmode/parts';
import ThemeSwitch from './ThemeSwitch';

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.charAt(0) ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.charAt(0) ?? '') : '';
  return (first + last).toUpperCase() || '?';
}

/** Open/close state for a popover: closes on Escape or a click outside. */
function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      ref.current?.querySelector<HTMLElement>('button')?.focus();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return { open, setOpen, ref };
}

/** Date and time, as in "Tue, Dec 15 · 5:47 PM". Updates every half minute. */
export function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);
  const day = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  const time = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return (
    <span className="pill clock" aria-label="Current date and time">
      <CalendarClock size={17} aria-hidden="true" />
      {day} · {time}
    </span>
  );
}

function BrandPicker({ onDone }: { onDone(): void }) {
  const openBrand = useOpenBrand();
  const brands = useLoad((s) => request<BrandSummary[]>('GET', '/api/godmode/brands', { signal: s }), []);
  const rows = brands.data ?? [];
  return (
    <>
      <div className="opt-label">Open a brand's dashboard</div>
      {brands.loading && !brands.data ? <span className="small muted" style={{ padding: '6px 10px' }}>Loading…</span> : null}
      {brands.error ? <span className="small muted" style={{ padding: '6px 10px' }}>Couldn't load brands.</span> : null}
      <div className="scroll-list">
        {rows.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => {
              onDone();
              leaveSafely(() => void openBrand(b));
            }}
          >
            <Building2 size={15} aria-hidden="true" /> {b.name}
          </button>
        ))}
      </div>
    </>
  );
}

/** The workspace pill: which platform, brand or vendor you are working in. Godmode can switch brand from it. */
export function WorkspacePill() {
  const { account, viewBrand: openBrandNow, setViewBrand } = useSession();
  // On the platform's own pages no brand is being looked at, even when one is still open.
  const viewBrand = useLocation().pathname.startsWith('/brand') ? openBrandNow : null;
  const navigate = useNavigate();
  const { open, setOpen, ref } = usePopover();
  if (!account) return null;

  if (account.role !== 'godmode') {
    const isVendor = account.role === 'vendor_admin' || account.role === 'vendor_operator';
    const name = isVendor ? account.vendor_name || account.company || account.name || account.username : (account.brand_name ?? 'Your brand');
    return (
      <span className="pill" title={isVendor ? 'Your printing vendor' : 'Your brand'}>
        <Layers size={17} aria-hidden="true" />
        {isVendor ? 'Vendor' : 'Brand'}: {name}
      </span>
    );
  }

  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="pill" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Layers size={17} aria-hidden="true" />
        {viewBrand ? `Viewing: ${viewBrand.name}` : 'Platform: TrueScan'}
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open ? (
        <div className="popover left" role="menu" aria-label="Workspace">
          {viewBrand ? (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                leaveSafely(() => {
                  setViewBrand(null);
                  navigate('/godmode');
                });
              }}
            >
              <Layers size={15} aria-hidden="true" /> Back to the platform
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              leaveSafely(() => {
                setViewBrand(null);
                navigate('/godmode/brands');
              });
            }}
          >
            <Building2 size={15} aria-hidden="true" /> See all brands
          </button>
          <BrandPicker onDone={() => setOpen(false)} />
        </div>
      ) : null}
    </div>
  );
}

/** The person pill: name, role, theme choice, password and sign out. */
export function UserMenu({ onSignOut }: { onSignOut(): void }): ReactNode {
  const { account } = useSession();
  const { open, setOpen, ref } = usePopover();
  if (!account) return null;
  const who = account.name || account.username;
  return (
    <div className="menu-wrap" ref={ref}>
      <button type="button" className="pill user" aria-haspopup="true" aria-expanded={open} aria-label={`Account menu, ${who}`} onClick={() => setOpen(!open)}>
        <span className="avatar" aria-hidden="true">
          {initials(who)}
        </span>
        <span className="name">{who}</span>
        <ChevronDown size={15} aria-hidden="true" />
      </button>
      {open ? (
        <div className="popover" role="menu" aria-label="Account">
          <div className="who-line">
            <b>{who}</b>
            <small>{ROLE_LABELS[account.role]}</small>
          </div>
          <div className="opt-label">Appearance</div>
          <ThemeSwitch />
          {account.role !== 'godmode' ? (
            <Link to="/change-password" onClick={() => setOpen(false)}>
              <KeyRound size={15} aria-hidden="true" /> Change password
            </Link>
          ) : null}
          <button type="button" onClick={onSignOut}>
            <LogOut size={15} aria-hidden="true" /> Sign out
          </button>
        </div>
      ) : null}
    </div>
  );
}
