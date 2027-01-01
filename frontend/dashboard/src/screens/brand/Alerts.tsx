import { useEffect, useRef } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import LabelActions, { labelForShoppers } from '../../components/LabelActions';
import ReportPhotos from '../../components/ReportPhotos';
import StatusSelect, { statusLabel } from '../../components/StatusSelect';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber, formatShortDateTime, issueLabel } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Alert, Report, ReviewStatus } from '../../lib/types';

/** Closed ones go to the end when the list loads. A row you close now stays where it is until then. */
function openFirst<T extends { status: ReviewStatus }>(rows: T[]): T[] {
  return [...rows.filter((r) => r.status !== 'closed'), ...rows.filter((r) => r.status === 'closed')];
}

const left = (rows: { status: ReviewStatus }[] | undefined) => {
  const open = (rows ?? []).filter((r) => r.status !== 'closed').length;
  return rows?.length ? (open ? `${formatNumber(open)} open of ${formatNumber(rows.length)}` : 'All closed') : '';
};

/** How often it failed and how far apart it was scanned, in one short line. */
function scansLine(a: Alert): string {
  const parts = [`${formatNumber(a.failed)} of ${formatNumber(a.scans)} scans did not match`];
  if (a.spread_km) parts.push(`up to ${formatNumber(a.spread_km)} km apart`);
  parts.push(`last scan ${formatShortDateTime(a.last_seen)}`);
  return parts.join(' · ');
}

export default function Alerts() {
  const api = useBrandApi();
  const toast = useToast();
  const { isBrandAdmin } = useSession();
  // The overview links to one label here, or to the reports.
  const wanted = Number(useSearchParams()[0].get('label')) || null;
  const toReports = useLocation().hash === '#reports';
  const row = useRef<HTMLTableRowElement>(null);
  const reportsPanel = useRef<HTMLElement>(null);
  const alerts = useLoad(async (signal) => openFirst(await api.get<Alert[]>('/api/brand/alerts', undefined, signal)), [api]);
  const reports = useLoad(async (signal) => openFirst(await api.get<Report[]>('/api/brand/reports', undefined, signal)), [api]);

  const patchAlert = (id: number, changes: Partial<Alert>) => alerts.setData((list) => (list ?? []).map((a) => (a.pattern_id === id ? { ...a, ...changes } : a)));
  const patchReport = (id: number, status: ReviewStatus) => reports.setData((list) => (list ?? []).map((r) => (r.id === id ? { ...r, status } : r)));

  const ready = Boolean((alerts.data || alerts.error) && (reports.data || reports.error));
  useEffect(() => {
    const target = toReports ? reportsPanel.current : row.current;
    if (!ready || !target) return;
    target.scrollIntoView?.({ block: toReports ? 'start' : 'center' });
    target.focus({ preventScroll: true });
  }, [ready, toReports, wanted]);

  const saveAlertStatus = (alert: Alert, status: ReviewStatus) => api.patch(`/api/brand/alerts/${alert.pattern_id}`, { status });

  async function setAlertStatus(alert: Alert, status: ReviewStatus) {
    patchAlert(alert.pattern_id, { status });
    try {
      await saveAlertStatus(alert, status);
      toast(`${alert.serial ?? `Label ${alert.pattern_id}`}: ${statusLabel(status)}`);
    } catch (err) {
      patchAlert(alert.pattern_id, { status: alert.status });
      toast(errorText(err));
    }
  }

  async function setReportStatus(report: Report, status: ReviewStatus) {
    patchReport(report.id, status);
    try {
      await api.patch(`/api/brand/reports/${report.id}`, { status });
      toast(`Report ${report.ref ?? report.id}: ${statusLabel(status)}`);
    } catch (err) {
      patchReport(report.id, report.status);
      toast(errorText(err));
    }
  }

  return (
    <>
      <PageHead title="Alerts & reports" description="Labels that look copied, and what shoppers reported." />
      <div className="stack">
        <section className="panel scroll" aria-labelledby="alerts-title">
          <header>
            <h3 id="alerts-title">Possible copied labels</h3>
            <span className="muted">{left(alerts.data)}</span>
          </header>
          {alerts.error ? <ErrorNote message={alerts.error} onRetry={alerts.reload} /> : null}
          {alerts.loading && !alerts.data ? <Loading /> : null}
          {alerts.data && alerts.data.length === 0 ? <Empty>No label looks copied right now. A label is listed when several scans fail in a short time, or when it is scanned in places too far apart.</Empty> : null}
          {alerts.data && alerts.data.length > 0 && !isBrandAdmin ? <p className="small muted">Only a brand admin can block a label or recall a batch.</p> : null}
          {alerts.data && alerts.data.length > 0 ? (
            <table className="top">
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Why it's listed</th>
                  <th>For shoppers</th>
                  <th>What you can do</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alerts.data.map((a) => {
                  const label = labelForShoppers(a.label_status ?? 'active', a.recalled);
                  const name = a.serial ?? `Label ${a.pattern_id}`;
                  return (
                    <tr
                      key={a.pattern_id}
                      ref={a.pattern_id === wanted ? row : undefined}
                      tabIndex={a.pattern_id === wanted ? -1 : undefined}
                      className={[a.status === 'closed' ? 'dim' : '', a.pattern_id === wanted ? 'here' : ''].join(' ').trim() || undefined}
                    >
                      <td>
                        <span className="mono">{name}</span>
                        <div className="small muted">{a.product}</div>
                        {a.batch_no ? <div className="small muted">Batch {a.batch_no}</div> : null}
                      </td>
                      <td className="wrap">
                        <Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity === 'high' ? 'High' : 'Medium'}</Chip> {a.reasons.join('; ')}
                        <div className="small muted">{scansLine(a)}</div>
                        {a.closed_before ? <div className="small">Again since you closed it on {formatDate(a.closed_before)}</div> : null}
                      </td>
                      <td className="wrap narrow">
                        <Chip tone={label.tone}>{label.label}</Chip>
                        <div className="small muted">{label.note}</div>
                      </td>
                      <td className="wrap">
                        <div className="actions">
                          <Link className="btn small" to={`/brand/scans?q=${encodeURIComponent(a.serial ?? '')}`} aria-label={`See its scans: ${name}`}>
                            See its scans
                          </Link>
                          <LabelActions
                            id={a.pattern_id}
                            serial={a.serial}
                            product={a.product}
                            status={a.label_status ?? 'active'}
                            onChanged={(label_status) => patchAlert(a.pattern_id, { label_status })}
                            onCloseAlert={a.status === 'closed' ? undefined : () => saveAlertStatus(a, 'closed').then(() => patchAlert(a.pattern_id, { status: 'closed' }))}
                          />
                          {a.recalled ? (
                            <Link className="btn small" to="/brand/recalls" aria-label={`See the recall: ${name}`}>
                              See the recall
                            </Link>
                          ) : isBrandAdmin && a.serial ? (
                            <Link className="btn small" to={`/brand/recalls?serial=${encodeURIComponent(a.serial)}&kind=batch`} aria-label={`Recall its batch: ${name}`}>
                              Recall its batch
                            </Link>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        <StatusSelect id={`alert-status-${a.pattern_id}`} label={`Status for ${name}`} value={a.status} onChange={(s) => void setAlertStatus(a, s)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </section>
        <section className="panel scroll" id="reports" ref={reportsPanel} tabIndex={-1} aria-labelledby="reports-title">
          <header>
            <h3 id="reports-title">Shopper reports</h3>
            <span className="muted">{left(reports.data) || 'Sent from the scanner\'s "Report a problem"'}</span>
          </header>
          {reports.error ? <ErrorNote message={reports.error} onRetry={reports.reload} /> : null}
          {reports.loading && !reports.data ? <Loading /> : null}
          {reports.data && reports.data.length === 0 ? <Empty>No shopper reports yet.</Empty> : null}
          {reports.data && reports.data.length > 0 ? (
            <table className="top">
              <thead>
                <tr>
                  <th>Problem</th>
                  <th>Notes and photos</th>
                  <th>Where bought</th>
                  <th>Label</th>
                  <th>Received</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {reports.data.map((r) => (
                  <tr key={r.id} className={r.status === 'closed' ? 'dim' : undefined}>
                    <td>
                      {issueLabel(r.issue_type)}
                      <div className="small muted mono">{r.ref ?? r.id}</div>
                    </td>
                    <td className="wrap">
                      {r.notes || (r.photos ? null : '—')}
                      {r.photos ? (
                        <div className="actions">
                          <ReportPhotos name={r.ref ?? String(r.id)} count={r.photos} load={(n) => api.bytes(`/api/brand/reports/${r.id}/photos/${n}`)} />
                        </div>
                      ) : null}
                    </td>
                    <td className="wrap narrow">{r.store || '—'}</td>
                    <td>
                      {r.code ? (
                        <Link className="mono" to={`/brand/scans?q=${encodeURIComponent(r.code)}`} aria-label={`See the scans of ${r.code}`}>
                          {r.code}
                        </Link>
                      ) : (
                        r.product || '—'
                      )}
                    </td>
                    <td>{formatDateTime(r.created_at)}</td>
                    <td>
                      <StatusSelect id={`report-status-${r.id}`} label={`Status for report ${r.ref ?? r.id}`} value={r.status} onChange={(s) => void setReportStatus(r, s)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      </div>
    </>
  );
}
