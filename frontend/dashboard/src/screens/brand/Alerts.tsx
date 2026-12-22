import { useState } from 'react';
import { Link } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDateTime, formatNumber, formatShortDateTime } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Alert, LabelAction, LabelStatus, Report, ReviewStatus } from '../../lib/types';

/** What shoppers are told about a label in each status. */
const LABEL_STATUS: Record<LabelStatus, { label: string; tone: 'ok' | 'warn' | 'bad'; note: string }> = {
  active: { label: 'In use', tone: 'ok', note: 'Shoppers see the normal answer' },
  flagged: { label: 'Flagged', tone: 'warn', note: 'Shoppers see Registered with a copies warning, and no offer' },
  blocked: { label: 'Blocked', tone: 'bad', note: 'Shoppers are told it was withdrawn' },
};

/** The actions each status allows, in the order they are offered. */
const ACTIONS_FOR: Record<LabelStatus, LabelAction[]> = {
  active: ['block'],
  flagged: ['clear_flag', 'block'],
  blocked: ['unblock'],
};

const ACTION_TEXT: Record<LabelAction, { button: string; title: string; body: string; done: string; danger?: boolean }> = {
  block: {
    button: 'Block',
    title: 'Block this label?',
    body: 'Every shopper who scans it from now on is told it was withdrawn, the original pack included. Do this when you are sure copies are out there. You can unblock it later.',
    done: 'Label blocked',
    danger: true,
  },
  unblock: {
    button: 'Unblock',
    title: 'Unblock this label?',
    body: 'Shoppers get the normal answer again, as before the block.',
    done: 'Label unblocked',
  },
  clear_flag: {
    button: 'Clear flag',
    title: 'Clear the flag on this label?',
    body: 'Shoppers stop seeing the copies warning. The scans so far no longer count, so the label is flagged again only if new scans point at copies.',
    done: 'Flag cleared',
  },
};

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
  const { isBrandAdmin } = useSession();
  const alerts = useLoad((signal) => api.get<Alert[]>('/api/brand/alerts', undefined, signal), [api]);
  const reports = useLoad((signal) => api.get<Report[]>('/api/brand/reports', undefined, signal), [api]);
  const act = useAction();
  const [pending, setPending] = useState<{ alert: Alert; action: LabelAction } | null>(null);

  function closeDialog() {
    setPending(null);
    act.setError(null);
  }

  async function confirmAction() {
    if (!pending) return;
    const { alert, action } = pending;
    const done = await act.run(() =>
      api.post<{ pattern_id: number; label_status: LabelStatus }>(`/api/brand/labels/${alert.pattern_id}/action`, { action }),
    );
    if (!done) return; // failed: the dialog shows why
    alerts.setData((list) => (list ?? []).map((a) => (a.pattern_id === alert.pattern_id ? { ...a, label_status: done.label_status } : a)));
    closeDialog();
    toast(ACTION_TEXT[action].done);
  }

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
            <span className="muted">
              Listed at 3 failed scans within 24 h, or scans over 100 km apart within 6 h. A label is flagged for shoppers when it is answered
              both Registered and Copy suspected, copies of it are suspected 3 times in 24 h, or it is scanned too far apart.
            </span>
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
                  <th>For shoppers</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alerts.data.map((a) => {
                  const labelStatus = LABEL_STATUS[a.label_status ?? 'active'];
                  return (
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
                      <Chip tone={labelStatus.tone}>{labelStatus.label}</Chip>
                      <div className="small muted">{labelStatus.note}</div>
                      {isBrandAdmin ? (
                        <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                          {ACTIONS_FOR[a.label_status ?? 'active'].map((action) => (
                            <button
                              key={action}
                              type="button"
                              className={`btn small${ACTION_TEXT[action].danger ? ' danger' : ''}`}
                              aria-label={`${ACTION_TEXT[action].button} ${a.serial ?? `label ${a.pattern_id}`}`}
                              onClick={() => setPending({ alert: a, action })}
                            >
                              {ACTION_TEXT[action].button}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <StatusSelect id={`alert-status-${a.pattern_id}`} label={`Status for ${a.serial ?? a.pattern_id}`} value={a.status} onChange={(s) => void setAlertStatus(a, s)} />
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
        </section>
        {pending ? (
          <ConfirmDialog
            title={ACTION_TEXT[pending.action].title}
            confirmLabel={ACTION_TEXT[pending.action].button}
            danger={ACTION_TEXT[pending.action].danger}
            busy={act.busy}
            error={act.error}
            onCancel={closeDialog}
            onConfirm={() => void confirmAction()}
          >
            <p>
              <span className="mono">{pending.alert.serial ?? `Label ${pending.alert.pattern_id}`}</span> · {pending.alert.product}
            </p>
            <p>{ACTION_TEXT[pending.action].body}</p>
          </ConfirmDialog>
        ) : null}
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
