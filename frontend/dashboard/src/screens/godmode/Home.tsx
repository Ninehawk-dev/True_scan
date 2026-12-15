import { ArrowRight, Building2, CheckCircle2, Factory, Printer, ScrollText, ServerCog, ShieldAlert, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import { ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { BrandSummary, GodmodeOverview } from '../../lib/types';
import { plural, useOpenBrand } from './parts';

const ICONS: Record<string, ReactNode> = {
  presses: <Printer size={18} />,
  mfa: <Users size={18} />,
  orphans: <Building2 size={18} />,
  unaccounted: <ShieldAlert size={18} />,
  dead: <ServerCog size={18} />,
  audit: <ScrollText size={18} />,
};

const CTA: Record<string, string> = {
  presses: 'Review',
  mfa: 'See people',
  orphans: 'Open',
  unaccounted: 'Look',
  dead: 'Look',
  audit: 'Look',
};

/** Where Godmode lands: what's on the platform, what needs a decision, and the next obvious step. */
export default function GodmodeHome() {
  const { account } = useSession();
  const openBrand = useOpenBrand();
  const overview = useLoad((s) => request<GodmodeOverview>('GET', '/api/godmode/overview', { signal: s }), []);
  const brands = useLoad((s) => request<BrandSummary[]>('GET', '/api/godmode/brands', { signal: s }), []);

  const data = overview.data;
  const brandRows = brands.data ?? [];
  const first = (account?.name || account?.username || '').split(/\s+/)[0];
  const empty = data && data.totals.brands === 0 && data.totals.vendors === 0;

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
        {overview.error ? <ErrorNote message={overview.error} onRetry={overview.reload} /> : null}
        {overview.loading && !data ? <Loading /> : null}
        {data ? (
          <>
            <div className="kpis four">
              <div className="kpi">
                <span className="k">Brands</span>
                <span className="v">{formatNumber(data.totals.brands)}</span>
                <span className="d">{data.totals.brands_suspended ? `${data.totals.brands_suspended} suspended · ` : ''}{plural(data.totals.people, 'person', 'people')} on the platform</span>
              </div>
              <div className="kpi">
                <span className="k">Printing vendors</span>
                <span className="v">{formatNumber(data.totals.vendors)}</span>
                <span className="d">{data.totals.vendors_suspended ? `${data.totals.vendors_suspended} suspended` : 'all active'}</span>
              </div>
              <div className="kpi">
                <span className="k">Labels made</span>
                <span className="v">{formatNumber(data.totals.labels)}</span>
                <span className="d">across all brands</span>
              </div>
              <div className="kpi">
                <span className="k">Shopper scans</span>
                <span className="v">{formatNumber(data.totals.scans_30d)}</span>
                <span className="d">in the last 30 days</span>
              </div>
            </div>

            <section className="panel" aria-labelledby="attention-title">
              <header>
                <h3 id="attention-title">Needs your attention</h3>
              </header>
              {data.attention.length === 0 ? (
                <p className="allclear">
                  <CheckCircle2 size={18} /> All clear. Nothing is waiting on you.
                </p>
              ) : (
                <ul className="attn">
                  {data.attention.map((item) => (
                    <li key={item.key} className={item.tone}>
                      <span className="ico" aria-hidden="true">
                        {ICONS[item.key] ?? <ShieldAlert size={18} />}
                      </span>
                      <div>
                        <b>{item.title}</b>
                        <p className="small muted">{item.detail}</p>
                      </div>
                      <Link className="btn small" to={item.to}>
                        {CTA[item.key] ?? 'Open'} <ArrowRight size={14} />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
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
            ) : (
              <section className="panel" aria-labelledby="platform-scans-title">
                <header>
                  <h3 id="platform-scans-title">Shopper scans, all brands</h3>
                  <span className="muted">Last 30 days</span>
                </header>
                <ScanChart series={data.series} />
              </section>
            )}
          </>
        ) : null}

        {brandRows.length > 0 ? (
          <section className="panel" aria-labelledby="open-title">
            <header>
              <h3 id="open-title">Brands</h3>
              <Link className="text-link" to="/godmode/brands">
                All brands <ArrowRight size={14} />
              </Link>
            </header>
            <p className="small muted" style={{ marginBottom: 6 }}>
              Open a brand's record, or its dashboard exactly as its team sees it. Changes there act on its real data.
            </p>
            <div className="list">
              {brandRows.slice(0, 6).map((b) => (
                <div key={b.id}>
                  <span>
                    <Link to={`/godmode/brands/${b.id}`}>
                      <b>{b.name}</b>
                    </Link>
                    <span className="small muted">
                      {' '}
                      · {plural(b.labels, 'label')} · {plural(b.scans_30d, 'scan')} this month
                      {b.status === 'suspended' ? ' · suspended' : ''}
                    </span>
                  </span>
                  <button type="button" className="btn small" onClick={() => void openBrand(b)}>
                    Open dashboard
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
