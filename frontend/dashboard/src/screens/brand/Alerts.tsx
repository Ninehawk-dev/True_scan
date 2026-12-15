import { Link } from 'react-router-dom';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDateTime, formatNumber, formatShortDateTime } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { Alert, Report, ReviewStatus } from '../../lib/types';

const STATUSES: { value: ReviewStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'investigating', label: 'Investigating' },
  { value: 'closed', label: 'Closed' },
];

function issueLabel(issue: string | null): string {
  if (!issue) return '—';
  const text = issue.replace(/[_-]+/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function StatusSelect({ id, value, label, onChange }: { id: string; value: ReviewStatus; label: string; onChange(value: ReviewStatus): void }) {
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as ReviewStatus)} className="btn small">
      {STATUSES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

export default function Alerts() {
  const api = useBrandApi();
  const toast = useToast();
  const alerts = useLoad((signal) => api.get<Alert[]>('/api/brand/alerts', undefined, signal), [api]);
  const reports = useLoad((signal) => api.get<Report[]>('/api/brand/reports', undefined, signal), [api]);

  async function setAlertStatus(alert: Alert, status: ReviewStatus) {
    const previous = alert.status;
    alerts.setData((list) => (list ?? []).map((a) => (a.pattern_id === alert.pattern_id ? { ...a, status } : a)));
    try {
      await api.patch(`/api/brand/alerts/${alert.pattern_id}`, { status });
    } catch (err) {
      alerts.setData((list) => (list ?? []).map((a) => (a.pattern_id === alert.pattern_id ? { ...a, status: previous } : a)));
      toast(errorText(err));
    }
  }

  async function setReportStatus(report: Report, status: ReviewStatus) {
    const previous = report.status;
    reports.setData((list) => (list ?? []).map((r) => (r.id === report.id ? { ...r, status } : r)));
    try {
      await api.patch(`/api/brand/reports/${report.id}`, { status });
    } catch (err) {
      reports.setData((list) => (list ?? []).map((r) => (r.id === report.id ? { ...r, status: previous } : r)));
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
            <span className="muted">Flagged at 3 failed scans within 24 h, or scans over 100 km apart within 6 h</span>
          </header>
          {alerts.error ? <ErrorNote message={alerts.error} onRetry={alerts.reload} /> : null}
          {alerts.loading && !alerts.data ? <Loading /> : null}
          {alerts.data && alerts.data.length === 0 ? <Empty>No labels are flagged right now.</Empty> : null}
          {alerts.data && alerts.data.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Label</th>
                  <th>Why it's flagged</th>
                  <th>Scans</th>
                  <th>Spread</th>
                  <th>Last seen</th>
                  <th>Severity</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alerts.data.map((a) => (
                  <tr key={a.pattern_id}>
                    <td>
                      <Link className="mono" to={`/brand/scans?q=${encodeURIComponent(a.serial ?? '')}`}>
                        {a.serial ?? `Label ${a.pattern_id}`}
                      </Link>
                      <div className="small muted">{a.product}</div>
                    </td>
                    <td className="wrap">{a.reasons.join('; ')}</td>
                    <td className="num">
                      {formatNumber(a.failed)} of {formatNumber(a.scans)} not verified
                    </td>
                    <td className="num">{a.spread_km === null ? '—' : `${formatNumber(a.spread_km)} km`}</td>
                    <td>{formatShortDateTime(a.last_seen)}</td>
                    <td>
                      <Chip tone={a.severity === 'high' ? 'bad' : 'warn'}>{a.severity === 'high' ? 'High' : 'Medium'}</Chip>
                    </td>
                    <td>
                      <StatusSelect id={`alert-status-${a.pattern_id}`} label={`Status for ${a.serial ?? a.pattern_id}`} value={a.status} onChange={(s) => void setAlertStatus(a, s)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
        <section className="panel scroll" aria-labelledby="reports-title">
          <header>
            <h3 id="reports-title">Shopper reports</h3>
            <span className="muted">Sent from the scanner's "Report a problem"</span>
          </header>
          {reports.error ? <ErrorNote message={reports.error} onRetry={reports.reload} /> : null}
          {reports.loading && !reports.data ? <Loading /> : null}
          {reports.data && reports.data.length === 0 ? <Empty>No shopper reports yet.</Empty> : null}
          {reports.data && reports.data.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Ref</th>
                  <th>Code</th>
                  <th>Issue</th>
                  <th>Where bought</th>
                  <th>Notes</th>
                  <th>Received</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {reports.data.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.ref ?? r.id}</td>
                    <td className="mono">{r.code ?? '—'}</td>
                    <td>{issueLabel(r.issue_type)}</td>
                    <td className="wrap">{r.store || '—'}</td>
                    <td className="wrap">{r.notes || '—'}</td>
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
