import { useState } from 'react';
import { Link } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import { StatusChip } from '../../components/JobAccounting';
import ScanMap from '../../components/ScanMap';
import SetupChecklist from '../../components/SetupChecklist';
import { Chip, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatNumber, formatPercent } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { JobCounts, Overview as OverviewData, PrintJob } from '../../lib/types';

/** Where this brand's labels are: assigned, printed and still pending, across jobs that aren't closed. */
function PrintingGlance() {
  const api = useBrandApi();
  const { isBrandAdmin } = useSession();
  const jobs = useLoad((signal) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, signal), [api]);
  const all = (jobs.data ?? []).filter((j) => !j.legacy);
  const open = all.filter((j) => j.status !== 'closed');
  const sum = (pick: (c: JobCounts) => number) => open.reduce((n, j) => n + (j.counts ? pick(j.counts) : 0), 0);
  const assigned = sum((c) => c.assigned);
  const printed = sum((c) => c.printed_ok);
  const pending = sum((c) => c.pending);

  return (
    <section className="panel" style={{ marginTop: 14 }} aria-labelledby="glance-title">
      <header>
        <h3 id="glance-title">Labels in print</h3>
        <Link className="btn small" to="/brand/bulk">
          All print jobs
        </Link>
      </header>
      {jobs.error ? <p className="small muted">Print jobs couldn't be loaded just now.</p> : null}
      {jobs.loading && !jobs.data ? <Loading /> : null}
      {jobs.data && open.length === 0 ? (
        <div className="stack" style={{ gap: 8 }}>
          <p className="small muted">
            {all.length === 0
              ? 'No labels have been sent to print yet. The usual order is below.'
              : 'Nothing is being printed right now. Every job so far is closed.'}
          </p>
          {all.length === 0 ? (
            <ol className="steps-list">
              {isBrandAdmin ? (
                <li>
                  <Link to="/brand/vendors">Choose a printing vendor</Link> that may print for you.
                </li>
              ) : null}
              <li>
                <Link to="/brand/products">Add your products</Link> so labels carry the right details.
              </li>
              <li>
                <Link to="/brand/bulk/new">Create a print job</Link>, assign it to the vendor, and follow it here.
              </li>
            </ol>
          ) : null}
        </div>
      ) : null}
      {open.length > 0 ? (
        <>
          <div className="kpis three" style={{ marginBottom: 10 }}>
            <div className="kpi">
              <span className="k">Assigned</span>
              <span className="v">{formatNumber(assigned)}</span>
              <span className="d">{open.length === 1 ? '1 job open' : `${open.length} jobs open`}</span>
            </div>
            <div className="kpi">
              <span className="k">Printed OK</span>
              <span className="v">{formatNumber(printed)}</span>
              <span className="d">declared by the vendor</span>
            </div>
            <div className="kpi">
              <span className="k">Pending</span>
              <span className="v">{formatNumber(pending)}</span>
              <span className="d">not declared yet</span>
            </div>
          </div>
          <div className="list">
            {open.slice(0, 5).map((j) => (
              <div key={j.id}>
                <span>
                  <Link to={`/brand/bulk/jobs/${j.id}`}>
                    <b>{j.name}</b>
                  </Link>
                  <span className="small muted">
                    {' '}
                    · {j.vendor_name ?? 'no vendor yet'}
                    {j.counts ? ` · ${formatNumber(j.counts.printed_ok)} of ${formatNumber(j.counts.assigned)} printed` : ''}
                  </span>
                </span>
                <StatusChip job={j} />
              </div>
            ))}
          </div>
        </>
      ) : null}
    </section>
  );
}

export default function Overview() {
  const api = useBrandApi();
  const { can, isBrandAdmin } = useSession();
  const [days, setDays] = useState(30);
  const tz = -new Date().getTimezoneOffset();
  const overview = useLoad((signal) => api.get<OverviewData>('/api/brand/overview', { days, tz_offset_minutes: tz }, signal), [api, days]);
  const d = overview.data;

  return (
    <>
      <PageHead
        title="Overview"
        description={
          d ? (
            <>
              {d.brand.name} {d.brand.sample ? <Chip tone="neutral">sample data</Chip> : null} · last {days} days, in your time zone
            </>
          ) : undefined
        }
        actions={
          <select id="ov-range" aria-label="Date range" className="btn" value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        }
      />
      {overview.error ? <ErrorNote message={overview.error} onRetry={overview.reload} /> : null}
      {isBrandAdmin ? <SetupChecklist /> : null}
      {!d && overview.loading ? <Loading /> : null}
      {d ? (
        <>
          <div className="kpis" aria-busy={overview.loading}>
            <div className="kpi">
              <span className="k">Scans</span>
              <span className="v">{formatNumber(d.kpis.scans)}</span>
              <span className="d">
                {formatNumber(d.kpis.labels_scanned)} label{d.kpis.labels_scanned === 1 ? '' : 's'} scanned
                {d.kpis.scans_without_location ? (
                  <>
                    {' · '}
                    <Link to="/brand/scans">{formatNumber(d.kpis.scans_without_location)} without location</Link>
                  </>
                ) : null}
              </span>
            </div>
            <div className="kpi">
              <span className="k">Matched</span>
              <span className="v" style={{ color: 'var(--ok)' }}>
                {formatNumber(d.kpis.genuine)}
              </span>
              <span className="d">{formatPercent(d.kpis.genuine, d.kpis.scans)} of scans</span>
            </div>
            <div className="kpi">
              <span className="k">Not confirmed</span>
              <span className="v" style={{ color: d.kpis.not_verified ? 'var(--bad)' : undefined }}>
                {formatNumber(d.kpis.not_verified)}
              </span>
              <span className="d">
                {d.kpis.suspicious} not confirmed · {d.kpis.counterfeit} not registered
              </span>
            </div>
            <div className="kpi">
              <span className="k">Open reports</span>
              <span className="v">{formatNumber(d.kpis.open_reports)}</span>
              <span className="d">
                <Link to="/brand/alerts">Review reports</Link>
              </span>
            </div>
            <div className="kpi">
              <span className="k">New warranties</span>
              <span className="v">{formatNumber(d.kpis.new_warranties)}</span>
              <span className="d">in the last {days} days</span>
            </div>
          </div>
          <div className="grid split">
            <section className="panel" aria-labelledby="chart-title">
              <header>
                <h3 id="chart-title">Scans per day</h3>
                <span className="legend">
                  <span>
                    <i className="swatch" style={{ background: 'var(--ok)' }} />
                    Matched
                  </span>
                  <span>
                    <i className="swatch" style={{ background: 'var(--bad)' }} />
                    Not confirmed
                  </span>
                </span>
              </header>
              <ScanChart series={d.series} />
            </section>
            <section className="panel" aria-labelledby="map-title">
              <header>
                <h3 id="map-title">Where it was scanned</h3>
                <span className="muted">{d.points.length ? `${d.points.length} located scans` : ''}</span>
              </header>
              <ScanMap points={d.points} />
            </section>
          </div>
          {can('labels') ? <PrintingGlance /> : null}
          <section className="panel" style={{ marginTop: 14 }} aria-labelledby="attention-title">
            <header>
              <h3 id="attention-title">Needs attention</h3>
              <Link className="btn small" to="/brand/alerts">
                Open alerts
              </Link>
            </header>
            {d.attention.length === 0 ? (
              <p className="small muted">
                Nothing needs attention. A label is flagged when 3 of its scans can't verify within 24 hours, or when it's scanned more than
                100 km apart within 6 hours.
              </p>
            ) : (
              <div className="list">
                {d.attention.map((a) => (
                  <div key={a.pattern_id}>
                    <span>
                      <b className="mono">{a.serial ?? `Label ${a.pattern_id}`}</b> · {a.product} · {a.reasons.join('; ')}
                    </span>
                    <Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity === 'high' ? 'High' : 'Medium'}</Chip>
                  </div>
                ))}
              </div>
            )}
          </section>
        </>
      ) : null}
    </>
  );
}
