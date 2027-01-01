import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CellMap from '../../components/CellMap';
import LabelActions, { labelForShoppers } from '../../components/LabelActions';
import ScanMap from '../../components/ScanMap';
import { Chip, Empty, ErrorNote, Loading, PageHead, VerdictChip, useToast } from '../../components/ui';
import { errorText, saveBlob } from '../../lib/api';
import { formatConfidence, formatCoords, formatDateTime, formatNumber, formatShortDateTime, plural, reasonLabel, resultLabel, toCsv, todayIso } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { LabelStatus, QrCheckRow, ScanDetail, ScanRow } from '../../lib/types';

const PAGE = 50;

const RESULTS = ['all', 'genuine', 'not_verified', 'copy_suspected', 'not_confirmed', 'not_registered'];
const LOCATIONS = ['any', 'shared', 'not_shared'];

/** A filter from the address, or the first choice when the address holds something else. */
const oneOf = (choices: string[], value: string | null) => (value && choices.includes(value) ? value : choices[0]);
const isoDay = (value: string | null) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '');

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

/** What shoppers are told about the scanned label now, and what can be done about it, right where the scan is read. */
function LabelNow({ scan, onChanged, onShowScans }: { scan: ScanDetail; onChanged(status: LabelStatus): void; onShowScans(serial: string): void }) {
  const { isBrandAdmin } = useSession();
  const serial = scan.serial;
  if (scan.pattern_id === null || !scan.label_status) return null;
  const now = labelForShoppers(scan.label_status, scan.recalled);
  return (
    <div>
      <h3 style={{ marginBottom: 6 }}>This label now</h3>
      <p className="small">
        <Chip tone={now.tone}>{now.label}</Chip> <span className="muted">{now.note}</span>
      </p>
      <div className="actions" style={{ marginTop: 10 }}>
        <LabelActions id={scan.pattern_id} serial={serial} product={scan.product} status={scan.label_status} onChanged={onChanged} />
        {serial ? (
          <button type="button" className="btn small" onClick={() => onShowScans(serial)}>
            All its scans
          </button>
        ) : null}
        {scan.recalled ? (
          <Link className="btn small" to="/brand/recalls">
            See the recall
          </Link>
        ) : isBrandAdmin && serial ? (
          <Link className="btn small" to={`/brand/recalls?serial=${encodeURIComponent(serial)}&kind=batch`}>
            Recall its batch
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function Detail({ id, onClose, onShowScans }: { id: number; onClose(): void; onShowScans(serial: string): void }) {
  const api = useBrandApi();
  const card = useRef<HTMLElement>(null);
  const scan = useLoad((signal) => api.get<ScanDetail>(`/api/brand/scans/${id}`, undefined, signal), [api, id]);
  // While the next scan loads, the last one must not stand under its number.
  const s = scan.data?.id === id ? scan.data : undefined;

  // The keyboard goes on from the card, not from the next of fifty rows.
  useEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, [id]);
  // On a narrow screen the card sits under the list, so bring it into view.
  // The braces matter: newer browsers return a promise from scrollIntoView, and an effect must not return one.
  useEffect(() => {
    card.current?.scrollIntoView?.({ block: 'nearest' });
  }, [id, s]);

  return (
    <section
      className="panel scan-card"
      ref={card}
      tabIndex={-1}
      aria-labelledby="scan-detail-title"
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose();
      }}
    >
      <header>
        <h3 id="scan-detail-title">Scan #{id}</h3>
        <span className="actions">
          {s ? <VerdictChip verdict={s.verdict} reason={s.reason} /> : null}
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
            {s.batch_no ? (
              <>
                <dt>Batch</dt>
                <dd className="mono">{s.batch_no}</dd>
              </>
            ) : null}
            <dt>Time</dt>
            <dd>{formatDateTime(s.created_at)}</dd>
            <dt>Result</dt>
            <dd>{resultLabel(s)}</dd>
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
            <dt>Location</dt>
            <dd className={s.location ? 'mono' : undefined}>{locationText(s)}</dd>
          </dl>
          <LabelNow scan={s} onChanged={(label_status) => scan.setData((now) => ({ ...(now ?? s), label_status }))} onShowScans={onShowScans} />
          {s.location ? (
            <ScanMap
              short
              showAccuracy
              points={[{ ...s.location, genuine: s.verdict === 'AUTHENTIC', serial: s.serial, created_at: s.created_at }]}
            />
          ) : null}
          <details className="advanced">
            <summary>Details for TrueScan support</summary>
            <div className="grid">
              <dl className="kv">
                <dt>Confidence</dt>
                <dd>{formatConfidence(s.confidence)}</dd>
                <dt>Moiré</dt>
                <dd>{formatConfidence(s.scores.moire)}</dd>
                <dt>Colour</dt>
                <dd>{formatConfidence(s.scores.color)}</dd>
                <dt>Correlation</dt>
                <dd>{formatConfidence(s.scores.correlation)}</dd>
                <dt>Gradient</dt>
                <dd>{formatConfidence(s.scores.gradient)}</dd>
              </dl>
              {s.cells ? <CellMap cells={s.cells} /> : null}
            </div>
          </details>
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
    <section className="panel scroll" style={{ marginTop: 16 }} aria-labelledby="qr-checks-title">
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
  // What is searched for stays in the address: Back, Refresh and a copied link all show the same list.
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const result = oneOf(RESULTS, params.get('result'));
  const location = oneOf(LOCATIONS, params.get('location'));
  const since = isoDay(params.get('since'));
  const until = isoDay(params.get('until'));
  const [search, setSearch] = useState(q);
  const typed = useRef(q);
  const [extra, setExtra] = useState<ScanRow[]>([]);
  const [more, setMore] = useState(false);
  const [exporting, setExporting] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const selected = Number(params.get('scan')) || null;
  const filtered = Boolean(q || since || until) || result !== 'all' || location !== 'any';
  const wrongWay = Boolean(since && until && since > until);

  const change = useCallback(
    (values: Record<string, string>) =>
      setParams(
        (now) => {
          const next = new URLSearchParams(now);
          for (const [key, value] of Object.entries(values)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true },
      ),
    [setParams],
  );

  useEffect(() => {
    const text = search.trim();
    if (text === typed.current) return undefined;
    const timer = setTimeout(() => {
      typed.current = text;
      change({ q: text });
    }, 300);
    return () => clearTimeout(timer);
  }, [search, change]);

  // A link to this page (from the menu or an alert) while it is open: the box follows the address.
  useEffect(() => {
    if (q === typed.current) return;
    typed.current = q;
    setSearch(q);
  }, [q]);

  const ask = (limit: number, offset: number) => ({
    result,
    location,
    q,
    since: since || undefined,
    until: until || undefined,
    tz_offset_minutes: -new Date().getTimezoneOffset(),
    limit,
    offset,
  });

  const page = useLoad(
    (signal) => {
      setExtra([]);
      return api.get<ScanPage>('/api/brand/scans', ask(PAGE, 0), signal);
    },
    [api, result, location, q, since, until],
  );
  const rows = [...(page.data?.scans ?? []), ...extra];
  const total = page.data?.total ?? 0;

  const select = (id: number | null) => change({ scan: id === null ? '' : String(id) });

  /** Back to the row the card was opened from, also for the keyboard. */
  function closeCard() {
    const row = list.current?.querySelector<HTMLElement>('tr[aria-selected="true"]');
    select(null);
    setTimeout(() => row?.focus(), 0);
  }

  function clearFilters() {
    showScansOf('');
  }

  function showScansOf(serial: string) {
    typed.current = serial;
    setSearch(serial);
    change({ q: serial, result: '', location: '', since: '', until: '' });
  }

  async function loadMore() {
    setMore(true);
    try {
      const next = await api.get<ScanPage>('/api/brand/scans', ask(PAGE, rows.length));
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
        const next = await api.get<ScanPage>('/api/brand/scans', ask(500, all.length));
        all.push(...next.scans);
        if (next.scans.length === 0 || all.length >= next.total) break;
      }
      const csv = toCsv(
        all.map((r) => ({
          id: r.id,
          time: formatDateTime(r.created_at),
          serial: r.serial,
          product: r.product,
          batch: r.batch_no,
          result: resultLabel(r),
          reason: reasonLabel(r.reason) ?? '',
          lat: r.location?.lat,
          lng: r.location?.lng,
          accuracy_m: r.location?.accuracy_m,
          location: r.location ? 'Shared' : locationText(r),
          confidence: r.confidence,
        })),
        [
          { key: 'id', label: 'Scan' },
          { key: 'time', label: 'Time' },
          { key: 'serial', label: 'Label' },
          { key: 'product', label: 'Product' },
          { key: 'batch', label: 'Batch' },
          { key: 'result', label: 'Result' },
          { key: 'reason', label: 'Reason' },
          { key: 'lat', label: 'Latitude' },
          { key: 'lng', label: 'Longitude' },
          { key: 'accuracy_m', label: 'Accuracy (m)' },
          { key: 'location', label: 'Location' },
          { key: 'confidence', label: 'Confidence' },
        ],
      );
      saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `scans-${todayIso()}.csv`);
      toast(`Exported ${plural(all.length, 'scan')}`);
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
        description="Every check of your labels, newest first. Pick one to see the photo, the place and what you can do."
        actions={
          <button type="button" className="btn" disabled={exporting || total === 0} onClick={() => void exportCsv()}>
            {exporting ? 'Exporting…' : 'Export CSV'}
          </button>
        }
      />
      <div className="filters">
        <input id="scans-search" aria-label="Search serial, product or batch" placeholder="Serial, product, batch" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select id="scans-result" aria-label="Result" value={result} onChange={(e) => change({ result: e.target.value === 'all' ? '' : e.target.value })}>
          <option value="all">All results</option>
          <option value="genuine">Matched</option>
          <option value="not_verified">Not matched (all)</option>
          <option value="copy_suspected">Copy suspected</option>
          <option value="not_confirmed">Not confirmed</option>
          <option value="not_registered">Not registered</option>
        </select>
        <select id="scans-location" aria-label="Location" value={location} onChange={(e) => change({ location: e.target.value === 'any' ? '' : e.target.value })}>
          <option value="any">Any location</option>
          <option value="shared">Location shared</option>
          <option value="not_shared">Not shared</option>
        </select>
        <label className="day" htmlFor="scans-since">
          From
          <input id="scans-since" type="date" max={until || todayIso()} value={since} onChange={(e) => change({ since: e.target.value })} />
        </label>
        <label className="day" htmlFor="scans-until">
          To
          <input id="scans-until" type="date" min={since || undefined} max={todayIso()} value={until} onChange={(e) => change({ until: e.target.value })} />
        </label>
        {filtered ? (
          <button type="button" className="btn small" onClick={clearFilters}>
            Clear filters
          </button>
        ) : null}
      </div>
      {wrongWay ? <p className="notice warn">The first day comes after the last day, so nothing can match.</p> : null}
      <div className={selected ? 'grid split' : 'stack'}>
        <div className="panel scroll" ref={list}>
          <header>
            <h3>{page.data ? plural(total, 'scan') : 'Scans'}</h3>
          </header>
          {page.error ? <ErrorNote message={page.error} onRetry={page.reload} /> : null}
          {page.loading && !page.data ? <Loading /> : null}
          {page.data && rows.length === 0 ? (
            filtered ? (
              <div className="empty">
                No scans match these filters.{' '}
                <button type="button" className="link-btn" onClick={clearFilters}>
                  Show all scans
                </button>
              </div>
            ) : (
              <Empty>No scans yet. They show up here as soon as a shopper checks one of your labels.</Empty>
            )
          ) : null}
          {rows.length > 0 ? (
            <table aria-busy={page.loading}>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Label</th>
                  <th>Result</th>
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
                    <td style={{ whiteSpace: 'normal', minWidth: 178 }}>
                      <span className="mono">{r.serial ?? '—'}</span>
                      {r.product ? (
                        <div className="small muted">
                          {r.product}
                          {r.batch_no ? (
                            <>
                              {' · '}
                              <span title="Batch" style={{ whiteSpace: 'nowrap' }}>
                                {r.batch_no}
                              </span>
                            </>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td style={{ whiteSpace: 'normal' }}>
                      <VerdictChip verdict={r.verdict} reason={r.reason} />
                      {reasonLabel(r.reason) ? <div className="small muted">{reasonLabel(r.reason)}</div> : null}
                    </td>
                    <td className={r.location ? 'mono' : 'muted'} style={{ whiteSpace: 'normal' }}>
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
        {selected ? <Detail id={selected} onClose={closeCard} onShowScans={showScansOf} /> : null}
      </div>
      <QrChecks />
    </>
  );
}
