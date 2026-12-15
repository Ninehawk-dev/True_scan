import { ArrowRight, Building2, CheckCircle2, Factory, Printer, ShieldAlert, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { AuditLog, BrandSummary, PlatformAccount, Press, Vendor } from '../../lib/types';

interface Item {
  key: string;
  tone: 'warn' | 'bad';
  icon: ReactNode;
  title: string;
  detail: string;
  to: string;
  cta: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

/** Where Godmode lands: what's on the platform, what needs a decision, and the next obvious step. */
export default function GodmodeHome() {
  const { account, setViewBrand } = useSession();
  const navigate = useNavigate();
  const brands = useLoad((s) => request<BrandSummary[]>('GET', '/api/godmode/brands', { signal: s }), []);
  const vendors = useLoad((s) => request<Vendor[]>('GET', '/api/godmode/vendors', { signal: s }), []);
  const presses = useLoad((s) => request<Press[]>('GET', '/api/godmode/presses', { signal: s }), []);
  const people = useLoad((s) => request<PlatformAccount[]>('GET', '/api/godmode/accounts', { signal: s }), []);
  const audit = useLoad((s) => request<AuditLog>('GET', '/api/godmode/audit', { signal: s, query: { limit: 1 } }), []);

  const loading = [brands, vendors, presses, people, audit].some((q) => q.loading && !q.data);
  const brandRows = brands.data ?? [];
  const vendorRows = vendors.data ?? [];

  const items: Item[] = [];
  const waiting = (presses.data ?? []).filter((p) => p.status === 'pending').length;
  if (waiting > 0) {
    items.push({
      key: 'presses',
      tone: 'warn',
      icon: <Printer size={18} />,
      title: `${plural(waiting, 'press')} waiting for your approval`,
      detail: 'A vendor cannot accept print jobs until its press is approved.',
      to: '/godmode/presses',
      cta: 'Review',
    });
  }
  const noMfa = (people.data ?? []).filter((a) => (a.role === 'brand_admin' || a.role === 'vendor_admin') && !a.mfa_enrolled).length;
  if (noMfa > 0) {
    items.push({
      key: 'mfa',
      tone: 'warn',
      icon: <Users size={18} />,
      title: `${plural(noMfa, 'admin')} without an authenticator`,
      detail: 'They are asked to set one up at their next sign-in. Nothing for you to do unless they are stuck.',
      to: '/godmode/people',
      cta: 'See people',
    });
  }
  const orphan = brandRows.filter((b) => b.admins === 0).length;
  if (orphan > 0) {
    items.push({
      key: 'orphan',
      tone: 'warn',
      icon: <Building2 size={18} />,
      title: `${plural(orphan, 'brand')} with no admin`,
      detail: 'Nobody can sign in to manage them. Open the brand to add one.',
      to: '/godmode/brands',
      cta: 'See brands',
    });
  }
  if (audit.data && !audit.data.chain.ok) {
    items.push({
      key: 'audit',
      tone: 'bad',
      icon: <ShieldAlert size={18} />,
      title: 'The activity log has been altered',
      detail: `It no longer matches itself from event ${audit.data.chain.broken_at ?? '?'}. Treat this as a security incident.`,
      to: '/godmode/activity',
      cta: 'Look',
    });
  }

  const labels = brandRows.reduce((n, b) => n + b.labels, 0);
  const scans = brandRows.reduce((n, b) => n + b.scans_30d, 0);
  const first = (account?.name || account?.username || '').split(/\s+/)[0];
  const empty = !loading && brandRows.length === 0 && vendorRows.length === 0;

  return (
    <>
      <PageHead
        title={first ? `Welcome, ${first}` : 'Welcome'}
        description="Everything on the platform at a glance, and anything that needs a decision from you."
        actions={
          <>
            <Link className="btn" to="/godmode/vendors">
              <Factory size={16} /> Add a printing vendor
            </Link>
            <Link className="btn primary" to="/godmode/brands?new=1">
              <Building2 size={16} /> Create a brand
            </Link>
          </>
        }
      />
      <div className="stack">
        <div className="kpis four">
          <div className="kpi">
            <span className="k">Brands</span>
            <span className="v">{formatNumber(brandRows.length)}</span>
            <span className="d">{plural(brandRows.reduce((n, b) => n + b.admins + b.members, 0), 'person', 'people')} across them</span>
          </div>
          <div className="kpi">
            <span className="k">Printing vendors</span>
            <span className="v">{formatNumber(vendorRows.length)}</span>
            <span className="d">{plural(vendorRows.reduce((n, v) => n + v.presses, 0), 'press', 'presses')} registered</span>
          </div>
          <div className="kpi">
            <span className="k">Labels made</span>
            <span className="v">{formatNumber(labels)}</span>
            <span className="d">across all brands</span>
          </div>
          <div className="kpi">
            <span className="k">Shopper scans</span>
            <span className="v">{formatNumber(scans)}</span>
            <span className="d">in the last 30 days</span>
          </div>
        </div>

        <section className="panel" aria-labelledby="attention-title">
          <header>
            <h3 id="attention-title">Needs your attention</h3>
          </header>
          {loading ? <Loading /> : null}
          {!loading && items.length === 0 ? (
            <p className="allclear">
              <CheckCircle2 size={18} /> All clear. Nothing is waiting on you.
            </p>
          ) : null}
          {items.length > 0 ? (
            <ul className="attn">
              {items.map((item) => (
                <li key={item.key} className={item.tone}>
                  <span className="ico" aria-hidden="true">
                    {item.icon}
                  </span>
                  <div>
                    <b>{item.title}</b>
                    <p className="small muted">{item.detail}</p>
                  </div>
                  <Link className="btn small" to={item.to}>
                    {item.cta} <ArrowRight size={14} />
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        {empty ? (
          <section className="panel" aria-labelledby="start-title">
            <header>
              <h3 id="start-title">Get started</h3>
            </header>
            <ol className="steps-list">
              <li>
                <b>Create a brand.</b> Give its first admin a temporary password; they set their own at first sign-in.
              </li>
              <li>
                <b>Add a printing vendor.</b> Brands then choose which vendors may print for them.
              </li>
              <li>
                <b>Approve the vendor's press</b> once they register it. Only then can they accept print jobs.
              </li>
            </ol>
          </section>
        ) : null}

        {brandRows.length > 0 ? (
          <section className="panel" aria-labelledby="open-title">
            <header>
              <h3 id="open-title">Open a brand's dashboard</h3>
              <Link className="text-link" to="/godmode/brands">
                All brands <ArrowRight size={14} />
              </Link>
            </header>
            <p className="small muted" style={{ marginBottom: 6 }}>
              You see exactly what that brand's team sees, and changes act on its real data.
            </p>
            <div className="list">
              {brandRows.slice(0, 6).map((b) => (
                <div key={b.id}>
                  <span>
                    <b>{b.name}</b>
                    <span className="small muted"> · {plural(b.labels, 'label')} · {plural(b.scans_30d, 'scan')} this month</span>
                  </span>
                  <button
                    type="button"
                    className="btn small"
                    onClick={() => {
                      setViewBrand({ id: b.id, name: b.name });
                      navigate('/brand/overview');
                    }}
                  >
                    Open
                  </button>
                </div>
              ))}
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
