import { useState } from 'react';
import { Link } from 'react-router-dom';
import ScanChart from '../../components/ScanChart';
import ScanMap from '../../components/ScanMap';
import { Chip, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatNumber, formatPercent } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { Overview as OverviewData } from '../../lib/types';

export default function Overview() {
  const api = useBrandApi();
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
      {!d && overview.loading ? <Loading /> : null}
      {d ? (
        <>
          <div className="kpis" aria-busy={overview.loading}>
            <div className="kpi">
              <span className="k">Scans</span>
              <span className="v">{formatNumber(d.kpis.scans)}</span>
              <span className="d">
                {formatNumber(d.kpis.labels_scanned)} label{d.kpis.labels_scanned === 1 ? '' : 's'} scanned
              </span>
            </div>
            <div className="kpi">
              <span className="k">Genuine</span>
              <span className="v" style={{ color: 'var(--ok)' }}>
                {formatNumber(d.kpis.genuine)}
              </span>
              <span className="d">{formatPercent(d.kpis.genuine, d.kpis.scans)} of scans</span>
            </div>
            <div className="kpi">
              <span className="k">Could not verify</span>
              <span className="v" style={{ color: d.kpis.not_verified ? 'var(--bad)' : undefined }}>
                {formatNumber(d.kpis.not_verified)}
              </span>
              <span className="d">
                {d.kpis.suspicious} suspicious · {d.kpis.counterfeit} counterfeit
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
                    Genuine
                  </span>
                  <span>
                    <i className="swatch" style={{ background: 'var(--bad)' }} />
                    Could not verify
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
