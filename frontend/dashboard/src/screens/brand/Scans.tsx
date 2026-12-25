import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import CellMap from '../../components/CellMap';
import ScanMap from '../../components/ScanMap';
import { Chip, Empty, ErrorNote, Loading, PageHead, VerdictChip, useToast } from '../../components/ui';
import { errorText, saveBlob } from '../../lib/api';
import { formatConfidence, formatCoords, formatDateTime, formatNumber, formatShortDateTime, reasonLabel, toCsv, todayIso, verdictLabel } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { QrCheckRow, ScanDetail, ScanRow } from '../../lib/types';

const PAGE = 50;

type ScanPage = { total: number; scans: ScanRow[] };

const QR_STATE: Record<QrCheckRow['state'], { label: string; tone: 'neutral' | 'warn' | 'bad' }> = {
  registered: { label: 'Registered', tone: 'neutral' },
  flagged: { label: 'Flagged', tone: 'warn' },
  withdrawn: { label: 'Withdrawn', tone: 'bad' },
};

function locationText(row: Pick<ScanRow, 'location' | 'location_status'>): string {
  if (row.location) return formatCoords(row.location.lat, row.location.lng, row.location.accuracy_m);
  if (row.location_status === 'declined' || row.location_status === 'denied') return 'Shopper said no';
  if (row.location_status === 'timeout') return 'Phone gave no position';
  if (row.location_status === 'unavailable') return 'Unavailable on device';
  if (row.location_status === 'expired') return 'Removed after 12 months';
  return 'Not shared';
}

function Detail({ id, onClose }: { id: number; onClose(): void }) {
  const api = useBrandApi();
  const scan = useLoad((signal) => api.get<ScanDetail>(`/api/brand/scans/${id}`, undefined, signal), [api, id]);
  const s = scan.data;
  return (
    <section className="panel" aria-labelledby="scan-detail-title">
      <header>
        <h3 id="scan-detail-title">Scan #{id}</h3>
        <span className="actions">
          {s ? <VerdictChip verdict={s.verdict} /> : null}
          <button type="button" className="btn small" onClick={onClose}>
            Close
          </button>
        </span>
      </header>
      {scan.error ? <ErrorNote message={scan.error} onRetry={scan.reload} /> : null}
      {!s && scan.loading ? <Loading /> : null}
      {s ? (
        <div className="stack">
          {s.photo_url ? <img className="photo" src={s.photo_url} alt={`Shopper's photo for scan ${s.id}`} /> : null}
          <dl className="kv">
            <dt>Label</dt>
            <dd className="mono">{s.serial ?? '—'}</dd>
            <dt>Product</dt>
            <dd>{s.product ?? '—'}</dd>
            <dt>Time</dt>
            <dd>{formatDateTime(s.created_at)}</dd>
            <dt>Result</dt>
            <dd>{verdictLabel(s.verdict)}</dd>
            {reasonLabel(s.reason) ? (
              <>
                <dt>Reason</dt>
                <dd>{reasonLabel(s.reason)}</dd>
              </>
            ) : null}
            {s.session_try ? (
              <>
                <dt>Answered on</dt>
                <dd>{`Photo ${s.session_try} of the scan`}</dd>
              </>
            ) : null}
            <dt>Confidence</dt>
            <dd>{formatConfidence(s.confidence)}</dd>
            <dt>Location</dt>
            <dd className={s.location ? 'mono' : undefined}>{locationText(s)}</dd>
          </dl>
          <div>
            <h3 style={{ marginBottom: 6 }}>Test scores</h3>
            <dl className="kv">
              <dt>Moiré</dt>
              <dd>{formatConfidence(s.scores.moire)}</dd>
              <dt>Colour</dt>
              <dd>{formatConfidence(s.scores.color)}</dd>
              <dt>Correlation</dt>
              <dd>{formatConfidence(s.scores.correlation)}</dd>
              <dt>Gradient</dt>
              <dd>{formatConfidence(s.scores.gradient)}</dd>
            </dl>
          </div>
          {s.cells ? <CellMap cells={s.cells} /> : null}
          {s.location ? (
            <ScanMap
              short
              showAccuracy
              points={[{ ...s.location, genuine: s.verdict === 'AUTHENTIC', serial: s.serial, created_at: s.created_at }]}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** People who opened the printed QR address. Shown apart from the camera scans: a QR look has no verdict. */
function QrChecks() {
  const api = useBrandApi();
  const checks = useLoad((signal) => api.get<{ total: number; checks: QrCheckRow[] }>('/api/brand/qr-checks', { limit: 20 }, signal), [api]);
  const data = checks.data;
  if (checks.error) return <ErrorNote message={checks.error} onRetry={checks.reload} />;
  if (!data) return checks.loading ? <Loading /> : null;
  return (
    <section className="panel scroll" aria-labelledby="qr-checks-title">
      <header>
        <h3 id="qr-checks-title">{`Label page checks (${formatNumber(data.total)})`}</h3>
        <span className="muted">People who opened the printed QR address. This is not the camera check, so it is not counted in the results above.</span>
      </header>
      {data.checks.length === 0 ? (
        <Empty>Nobody has opened a printed QR address yet.</Empty>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Time</th>
              <th>Label</th>
              <th>Page showed</th>
              <th>Location</th>
            </tr>
          </thead>
          <tbody>
            {data.checks.map((c) => (
              <tr key={c.id}>
                <td>{formatShortDateTime(c.created_at)}</td>
                <td className="mono">{c.serial ?? '—'}</td>
                <td>
                  <Chip tone={QR_STATE[c.state]?.tone ?? 'neutral'}>{QR_STATE[c.state]?.label ?? c.state}</Chip>
                </td>
                <td className={c.location ? 'mono' : 'muted'}>
                  {c.location ? locationText(c) : <Chip tone={['declined', 'denied', 'timeout'].includes(c.location_status) ? 'warn' : 'neutral'}>{locationText(c)}</Chip>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

export default function Scans() {
  const api = useBrandApi();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState(params.get('q') ?? '');
  const [q, setQ] = useState(search);
  const [result, setResult] = useState('all');
  const [location, setLocation] = useState('any');
  const [extra, setExtra] = useState<ScanRow[]>([]);
  const [more, setMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const selected = Number(params.get('scan')) || null;

  useEffect(() => {
    const timer = setTimeout(() => setQ(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const page = useLoad(
    (signal) => {
      setExtra([]);
      return api.get<ScanPage>('/api/brand/scans', { result, location, q, limit: PAGE, offset: 0 }, signal);
    },
    [api, result, location, q],
  );
  const rows = [...(page.data?.scans ?? []), ...extra];
  const total = page.data?.total ?? 0;

  function select(id: number | null) {
    const next = new URLSearchParams(params);
    if (id === null) next.delete('scan');
    else next.set('scan', String(id));
    setParams(next, { replace: true });
  }

  async function loadMore() {
    setMore(true);
    try {
      const next = await api.get<ScanPage>('/api/brand/scans', { result, location, q, limit: PAGE, offset: rows.length });
      setExtra((current) => [...current, ...next.scans]);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setMore(false);
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      const all: ScanRow[] = [];
      while (true) {
        const next = await api.get<ScanPage>('/api/brand/scans', { result, location, q, limit: 500, offset: all.length });
        all.push(...next.scans);
        if (next.scans.length === 0 || all.length >= next.total) break;
      }
      const csv = toCsv(
        all.map((r) => ({
          id: r.id,
          time: formatDateTime(r.created_at),
          serial: r.serial,
          product: r.product,
          result: verdictLabel(r.verdict),
          reason: reasonLabel(r.reason) ?? '',
          confidence: r.confidence,
          lat: r.location?.lat,
          lng: r.location?.lng,
          accuracy_m: r.location?.accuracy_m,
          location: r.location ? 'Shared' : locationText(r),
        })),
        [
          { key: 'id', label: 'Scan' },
          { key: 'time', label: 'Time' },
          { key: 'serial', label: 'Label' },
          { key: 'product', label: 'Product' },
          { key: 'result', label: 'Result' },
          { key: 'reason', label: 'Reason' },
          { key: 'confidence', label: 'Confidence' },
          { key: 'lat', label: 'Latitude' },
          { key: 'lng', label: 'Longitude' },
          { key: 'accuracy_m', label: 'Accuracy (m)' },
          { key: 'location', label: 'Location' },
        ],
      );
      saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `scans-${todayIso()}.csv`);
      toast(`Exported ${formatNumber(all.length)} scans`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHead
        title="Scans"
        description="Every check of your labels, newest first. Exact GPS appears when the shopper chose to share it."
        actions={
          <button type="button" className="btn" disabled={exporting || total === 0} onClick={() => void exportCsv()}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />
      <div className="filters">
        <input id="scans-search" aria-label="Search serial or product" placeholder="Search serial or product" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select id="scans-result" aria-label="Result" value={result} onChange={(e) => setResult(e.target.value)}>
          <option value="all">All results</option>
          <option value="genuine">Matched</option>
          <option value="not_verified">Could not verify</option>
        </select>
        <select id="scans-location" aria-label="Location" value={location} onChange={(e) => setLocation(e.target.value)}>
          <option value="any">Any location</option>
          <option value="shared">Location shared</option>
          <option value="not_shared">Not shared</option>
        </select>
      </div>
      <div className={selected ? 'grid split' : 'stack'}>
        <div className="panel scroll">
          <header>
            <h3>{page.data ? `${formatNumber(total)} scan${total === 1 ? '' : 's'}` : 'Scans'}</h3>
          </header>
          {page.error ? <ErrorNote message={page.error} onRetry={page.reload} /> : null}
          {page.loading && !page.data ? <Loading /> : null}
          {page.data && rows.length === 0 ? <Empty>No scans match these filters.</Empty> : null}
          {rows.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Label</th>
                  <th>Result</th>
                  <th>Confidence</th>
                  <th>Location</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr
                    key={r.id}
                    className="link"
                    aria-selected={selected === r.id}
                    tabIndex={0}
                    onClick={() => select(r.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        select(r.id);
                      }
                    }}
                  >
                    <td>{formatShortDateTime(r.created_at)}</td>
                    <td className="mono">{r.serial ?? '—'}</td>
                    <td>
                      <VerdictChip verdict={r.verdict} />
                      {reasonLabel(r.reason) ? <div className="muted">{reasonLabel(r.reason)}</div> : null}
                    </td>
                    <td className="num">{formatConfidence(r.confidence)}</td>
                    <td className={r.location ? 'mono' : 'muted'}>
                      {r.location ? locationText(r) : <Chip tone={['declined', 'denied', 'timeout'].includes(r.location_status) ? 'warn' : 'neutral'}>{locationText(r)}</Chip>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {rows.length < total ? (
            <div className="actions" style={{ marginTop: 12, justifyContent: 'center' }}>
              <button type="button" className="btn" disabled={more} onClick={() => void loadMore()}>
                {more ? 'Loading…' : `Show ${Math.min(PAGE, total - rows.length)} more`}
              </button>
            </div>
          ) : null}
        </div>
        {selected ? <Detail id={selected} onClose={() => select(null)} /> : null}
      </div>
      <QrChecks />
    </>
  );
}
