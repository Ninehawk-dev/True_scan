import { CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatNumber, formatShortDateTime } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { Signals as SignalsData } from '../../lib/types';
import { JobsTable, useOpenBrand } from './parts';

/** What looks wrong across all brands: copied-looking labels, not-registered scans, labels nobody accounted for. */
export default function Signals() {
  const signals = useLoad((signal) => request<SignalsData>('GET', '/api/godmode/signals', { signal }), []);
  const open = useOpenBrand();
  const data = signals.data;
  const quiet = data && data.flagged.length === 0 && data.unaccounted.length === 0;

  return (
    <>
      <PageHead
        title="Signals"
        description="Where counterfeiting or print problems may be happening, across every brand. Open a brand to review and close an alert; the decision belongs to its team."
      />
      {signals.error ? <ErrorNote message={signals.error} onRetry={signals.reload} /> : null}
      {signals.loading && !data ? <Loading /> : null}
      {data ? (
        <div className="stack">
          {quiet ? (
            <p className="allclear">
              <CheckCircle2 size={18} /> Nothing looks wrong right now. No flagged labels and no unaccounted print jobs.
            </p>
          ) : null}

          <section className="panel scroll" aria-labelledby="flagged-title">
            <header>
              <h3 id="flagged-title">Flagged labels</h3>
              <span className="muted">Scanned many times, failing, or seen far apart</span>
            </header>
            {data.flagged.length === 0 ? (
              <Empty>No label is flagged.</Empty>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Brand</th>
                    <th>Label</th>
                    <th>Why</th>
                    <th>Scans</th>
                    <th>Failed</th>
                    <th>Last seen</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {data.flagged.map((a) => (
                    <tr key={`${a.brand_id}-${a.pattern_id}`}>
                      <td>
                        <Link to={`/godmode/brands/${a.brand_id}`}>{a.brand_name}</Link>
                      </td>
                      <td>
                        <span className="mono">{a.serial ?? `#${a.pattern_id}`}</span>
                        <div className="small muted">{a.product}</div>
                      </td>
                      <td className="wrap">
                        <Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity === 'high' ? 'High' : 'Medium'}</Chip>{' '}
                        <span className="small">{a.reasons.join(' · ')}</span>
                      </td>
                      <td className="num">{formatNumber(a.scans)}</td>
                      <td className="num">{formatNumber(a.failed)}</td>
                      <td>{formatShortDateTime(a.last_seen)}</td>
                      <td>
                        <button type="button" className="btn small" onClick={() => void open({ id: a.brand_id, name: a.brand_name }, '/brand/alerts')}>
                          Review
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel scroll" aria-labelledby="by-brand-title">
            <header>
              <h3 id="by-brand-title">Scans that did not verify, by brand</h3>
              <span className="muted">Not registered and not confirmed results</span>
            </header>
            {data.by_brand.length === 0 ? (
              <Empty>No shopper has scanned a label in the last 30 days.</Empty>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Brand</th>
                    <th>Last 7 days</th>
                    <th>Last 30 days</th>
                  </tr>
                </thead>
                <tbody>
                  {data.by_brand.map((r) => (
                    <tr key={r.brand_id}>
                      <td>
                        <Link to={`/godmode/brands/${r.brand_id}`}>{r.brand_name ?? `Brand ${r.brand_id}`}</Link>
                      </td>
                      <td className="small">
                        {formatNumber(r.d7.counterfeit)} not registered · {formatNumber(r.d7.suspicious)} not confirmed <span className="muted">of {formatNumber(r.d7.total)} scans</span>
                      </td>
                      <td className="small">
                        {formatNumber(r.d30.counterfeit)} not registered · {formatNumber(r.d30.suspicious)} not confirmed <span className="muted">of {formatNumber(r.d30.total)} scans</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="panel" aria-labelledby="unaccounted-title">
            <header>
              <h3 id="unaccounted-title">Closed jobs with unaccounted labels</h3>
              <span className="muted">The vendor closed the job without saying what happened to some labels, so those labels were switched off</span>
            </header>
            <JobsTable jobs={data.unaccounted} empty="No closed job has unaccounted labels." />
          </section>
        </div>
      ) : null}
    </>
  );
}
