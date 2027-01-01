import { ArrowRight, BarChart3, Building2, CheckCircle2, ChevronRight, Layers, Plus, Printer, QrCode, ScanLine, ScrollText, ServerCog, ShieldAlert, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import StatTile from '../../components/StatTile';
import { ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatNumber, formatShortDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { platformText } from '../../lib/activityWords';
import { useSession } from '../../lib/session';
import type { BrandSummary, GodmodeOverview } from '../../lib/types';
import { plural, useOpenBrand } from './parts';

const ICONS: Record<string, ReactNode> = {
  presses: <Printer size={18} />,
  mfa: <Users size={18} />,
  orphans: <Building2 size={18} />,
  unaccounted: <ShieldAlert size={18} />,
  late: <Printer size={18} />,
  flagged: <ShieldAlert size={18} />,
  dead: <ServerCog size={18} />,
  audit: <ScrollText size={18} />,
};

const CTA: Record<string, string> = {
  presses: 'Review',
  mfa: 'See people',
  orphans: 'Add an admin',
  late: 'See them',
  flagged: 'Review',
  unaccounted: 'Look',
  dead: 'Look',
  audit: 'Look',
};

/** "orphans:vendors/2" is an item of the kind "orphans". */
const kindOf = (key: string) => key.split(':')[0] ?? key;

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
        description="Everything on the TrueScan platform at a glance, and anything that needs a decision from you."
        actions={
          <>
            <Link className="btn" to="/godmode/vendors">
              <Printer size={16} /> Add a printing vendor
            </Link>
            <Link className="btn primary" to="/godmode/brands?new=1">
              <Plus size={16} /> Create brand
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
              <StatTile
                tone="green"
                icon={<Layers size={22} />}
                label="Brands"
                value={formatNumber(data.totals.brands)}
                detail={`${data.totals.brands_suspended ? `${data.totals.brands_suspended} suspended · ` : ''}${plural(data.totals.people, 'person', 'people')} in them`}
              />
              <StatTile
                icon={<Printer size={22} />}
                label="Printing vendors"
                value={formatNumber(data.totals.vendors)}
                detail={data.totals.vendors_suspended ? `${data.totals.vendors_suspended} suspended` : 'all active'}
              />
              <StatTile tone="amber" icon={<QrCode size={22} />} label="Labels made" value={formatNumber(data.totals.labels)} detail="across all brands" />
              <StatTile tone="blue" icon={<ScanLine size={22} />} label="Shopper scans" value={formatNumber(data.totals.scans_30d)} detail={`in the last 30 days · ${formatNumber(data.totals.qr_checks_30d ?? 0)} QR page checks`} />
            </div>

            <div className="grid split">
              <section className="panel" aria-labelledby="attention-title">
                <header>
                  <h3 id="attention-title">Needs your action</h3>
                  {data.attention.length > 0 ? <span className="count-chip">{plural(data.attention.length, 'thing')}</span> : null}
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
                          {ICONS[kindOf(item.key)] ?? <ShieldAlert size={18} />}
                        </span>
                        <div>
                          <b>{item.title}</b>
                          <p className="small muted">{item.detail}</p>
                        </div>
                        <Link className="btn small" to={item.to}>
                          {(item.key === 'orphans' ? 'See brands' : CTA[kindOf(item.key)]) ?? 'Open'} <ArrowRight size={14} />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
                {(data.notes ?? []).map((note) => (
                  <p key={note.key} className="small muted" style={{ marginTop: 10 }}>
                    {note.title}. {note.detail} <Link to={note.to}>See people</Link>
                  </p>
                ))}
              </section>

              <div className="stack">
                <section className="panel" aria-labelledby="latest-title">
                  <header>
                    <h3 id="latest-title">Latest activity</h3>
                    <Link className="text-link" to="/godmode/activity" aria-label="Open the activity log">
                      <ChevronRight size={18} />
                    </Link>
                  </header>
                  {(data.latest ?? []).length === 0 ? (
                    <p className="small muted">Nothing has changed yet.</p>
                  ) : (
                    <div className="list">
                      {(data.latest ?? []).map((e) => (
                        <div key={e.seq}>
                          <span>
                            {platformText(e)}
                            <span className="small muted">
                              {' '}
                              · {e.actor?.username ?? 'TrueScan'} · {formatShortDateTime(e.at)}
                            </span>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
                <section className="panel" aria-labelledby="verify-title">
                  <header>
                    <h3 id="verify-title">Verification overview</h3>
                    <BarChart3 size={20} aria-hidden="true" style={{ color: 'var(--muted)' }} />
                  </header>
                  <p className="small muted" style={{ marginBottom: 10 }}>
                    Overview of product verifications (shopper scans), all brands.
                  </p>
                  {empty ? null : <ScanChart series={data.series} />}
                </section>
              </div>
            </div>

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
                    <b>Add a printing vendor.</b> Brands then choose which vendors may print for them. They can also add their own.
                  </li>
                  <li>
                    <b>Approve the vendor's press</b> once they register it. Only then can they accept print jobs.
                  </li>
                </ol>
              </section>
            ) : null}
          </>
        ) : null}

        {brandRows.length > 0 ? (
          <section className="panel" aria-labelledby="open-title">
            <header>
              <h3 id="open-title">Your brands</h3>
              <Link className="text-link" to="/godmode/brands">
                All brands <ArrowRight size={14} />
              </Link>
            </header>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Brand</th>
                    <th>Labels made</th>
                    <th>Scans this month</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {brandRows.slice(0, 6).map((b, i) => (
                    <tr key={b.id} className={b.status === 'suspended' ? 'dim' : undefined}>
                      <td>
                        <span className="org">
                          <span className={`org-mark c${i % 4}`} aria-hidden="true">
                            {b.name.trim().charAt(0).toUpperCase() || '?'}
                          </span>
                          <Link to={`/godmode/brands/${b.id}`}>{b.name}</Link>
                          {b.status === 'suspended' ? <span className="small muted">suspended</span> : null}
                        </span>
                      </td>
                      <td className="num">{formatNumber(b.labels)}</td>
                      <td className="num">{formatNumber(b.scans_30d)}</td>
                      <td>
                        <button type="button" className="btn small" aria-label="Open dashboard" onClick={() => void openBrand(b)}>
                          Open <ArrowRight size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
