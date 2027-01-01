import { useState } from 'react';
import { Link } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import { StatusChip } from '../../components/JobAccounting';
import ScanMap from '../../components/ScanMap';
import SetupChecklist from '../../components/SetupChecklist';
import { Chip, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatNumber, formatPercent, plural, todayIso } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { isFinished } from '../../lib/jobs';
import { useSession } from '../../lib/session';
import type { JobCounts, Overview as OverviewData, PrintJob } from '../../lib/types';

/** Where this brand's labels are: assigned, printed and still pending, across jobs that aren't finished. */
function PrintingGlance() {
  const api = useBrandApi();
  const jobs = useLoad((signal) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, signal), [api]);
  const all = (jobs.data ?? []).filter((j) => !j.legacy);
  const open = all.filter((j) => !isFinished(j));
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
        <p className="small muted">
          {all.length === 0 ? (
            <>
              No labels have been sent to print yet. <Link to="/brand/bulk/new">Create a print job</Link> to start.
            </>
          ) : (
            'Nothing is being printed right now. Every job so far is finished.'
          )}
        </p>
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
              <span className="d">declared so far</span>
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
                    · {j.vendor_name ?? 'no vendor'}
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
  const waiting = d?.attention_total ?? d?.attention.length ?? 0;
  /** The list behind a tile: the same days and the same filter, so it holds as many scans as the tile says. */
  const scans = (filter = '') => `/brand/scans?since=${todayIso(-(days - 1))}${filter}`;
  const notMatched: [number | undefined, string, string][] = d
    ? [
        [d.kpis.copy_suspected, 'copy suspected', 'copy_suspected'],
        [d.kpis.suspicious, 'not confirmed', 'not_confirmed'],
        [d.kpis.counterfeit, 'not registered', 'not_registered'],
      ]
    : [];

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
              <span className="v">
                <Link to={scans()}>{formatNumber(d.kpis.scans)}</Link>
              </span>
              <span className="d">
                {plural(d.kpis.labels_scanned, 'label')} scanned
                {d.kpis.scans_without_location ? (
                  <>
                    {' · '}
                    <Link to={scans('&location=not_shared')}>{formatNumber(d.kpis.scans_without_location)} without location</Link>
                  </>
                ) : null}
              </span>
            </div>
            <div className="kpi">
              <span className="k">Matched</span>
              <span className="v" style={{ color: 'var(--ok)' }}>
                <Link to={scans('&result=genuine')}>{formatNumber(d.kpis.genuine)}</Link>
              </span>
              <span className="d">{formatPercent(d.kpis.genuine, d.kpis.scans)} of scans</span>
            </div>
            <div className="kpi">
              <span className="k">Not matched</span>
              <span className="v" style={{ color: d.kpis.not_verified ? 'var(--bad)' : undefined }}>
                <Link to={scans('&result=not_verified')}>{formatNumber(d.kpis.not_verified)}</Link>
              </span>
              <span className="d">
                {d.kpis.not_verified
                  ? notMatched
                      .filter(([n]) => n)
                      .map(([n, words, filter], i) => (
                        <span key={filter}>
                          {i ? ' · ' : ''}
                          <Link to={scans(`&result=${filter}`)}>
                            {formatNumber(n)} {words}
                          </Link>
                        </span>
                      ))
                  : 'none in this period'}
              </span>
            </div>
            <div className="kpi">
              <span className="k">Open reports</span>
              <span className="v">{formatNumber(d.kpis.open_reports)}</span>
              <span className="d">
                <Link to="/brand/alerts#reports">Review reports</Link>
              </span>
            </div>
            <div className="kpi">
              <span className="k">New warranties</span>
              <span className="v">{formatNumber(d.kpis.new_warranties)}</span>
              <span className="d">{can('warranties') ? <Link to="/brand/warranties">See the warranties</Link> : `in the last ${days} days`}</span>
            </div>
          </div>
          <section className="panel" style={{ marginBottom: 14 }} aria-labelledby="attention-title">
            <header>
              <h3 id="attention-title">Needs attention</h3>
              {waiting > d.attention.length ? <span className="muted">{`${d.attention.length} of ${formatNumber(waiting)}`}</span> : null}
              <Link className="btn small" to="/brand/alerts">
                Open alerts
              </Link>
            </header>
            {d.attention.length === 0 ? (
              <p className="small muted">Nothing needs attention. A label shows up here when its scans look unusual.</p>
            ) : (
              <div className="list">
                {d.attention.map((a) => (
                  <div key={a.pattern_id}>
                    <span>
                      <Link to={`/brand/alerts?label=${a.pattern_id}`}>
                        <b className="mono">{a.serial ?? `Label ${a.pattern_id}`}</b>
                      </Link>{' '}
                      · {a.product} · {a.reasons.join('; ')}
                    </span>
                    <Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity === 'high' ? 'High' : 'Medium'}</Chip>
                  </div>
                ))}
              </div>
            )}
          </section>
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
                    Not matched
                  </span>
                </span>
              </header>
              <ScanChart series={d.series} />
            </section>
            <section className="panel" aria-labelledby="map-title">
              <header>
                <h3 id="map-title">Where it was scanned</h3>
                <span className="muted">{d.points.length ? plural(d.points.length, 'located scan') : ''}</span>
              </header>
              <ScanMap points={d.points} />
            </section>
          </div>
          {can('labels') ? <PrintingGlance /> : null}
        </>
      ) : null}
    </>
  );
}
