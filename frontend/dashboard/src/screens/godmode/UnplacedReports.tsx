import { useState } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import ReportPhotos from '../../components/ReportPhotos';
import StatusSelect, { statusLabel } from '../../components/StatusSelect';
import { useToast } from '../../components/ui';
import { errorText, fetchBytes, request } from '../../lib/api';
import { formatDateTime, issueLabel } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import type { BrandSummary, Report, ReviewStatus } from '../../lib/types';

interface UnplacedReportsProps {
  reports: Report[];
  brands: BrandSummary[];
  onChange(update: (reports: Report[]) => Report[]): void;
}

/** What shoppers reported about products whose code we don't know: no brand sees these until staff pass them on. */
export default function UnplacedReports({ reports, brands, onChange }: UnplacedReportsProps) {
  const toast = useToast();
  const { busy, error, setError, run } = useAction();
  const [passing, setPassing] = useState<{ report: Report; brand: BrandSummary }>();
  const nameOf = (report: Report) => report.ref ?? String(report.id);
  const patch = (report: Report, body: { status?: ReviewStatus; brand_id?: number }) => request('PATCH', `/api/godmode/reports/${report.id}`, { body });

  async function setStatus(report: Report, status: ReviewStatus) {
    const put = (value: ReviewStatus) => onChange((list) => list.map((r) => (r.id === report.id ? { ...r, status: value } : r)));
    put(status);
    try {
      await patch(report, { status });
      toast(`Report ${nameOf(report)}: ${statusLabel(status)}`);
    } catch (err) {
      put(report.status);
      toast(errorText(err));
    }
  }

  async function passOn() {
    if (!passing) return;
    const { report, brand } = passing;
    const done = await run(async () => {
      await patch(report, { brand_id: brand.id });
      return true;
    });
    if (!done) return;
    onChange((list) => list.filter((r) => r.id !== report.id));
    setPassing(undefined);
    toast(`Report ${nameOf(report)} passed on to ${brand.name}`);
  }

  return (
    <>
      <table className="top">
        <thead>
          <tr>
            <th>Problem</th>
            <th>Product, as the shopper wrote it</th>
            <th>Where bought</th>
            <th>Notes and photos</th>
            <th>Received</th>
            <th>Pass on to a brand</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {reports.map((r) => (
            <tr key={r.id} className={r.status === 'closed' ? 'dim' : undefined}>
              <td>
                {issueLabel(r.issue_type)}
                <div className="small muted mono">{nameOf(r)}</div>
              </td>
              <td className="wrap narrow">{r.product || '—'}</td>
              <td className="wrap narrow">{r.store || '—'}</td>
              <td className="wrap">
                {r.notes || (r.photos ? null : '—')}
                {r.photos ? (
                  <div className="actions">
                    <ReportPhotos name={nameOf(r)} count={r.photos} load={(n) => fetchBytes(`/api/godmode/reports/${r.id}/photos/${n}`)} />
                  </div>
                ) : null}
              </td>
              <td>{formatDateTime(r.created_at)}</td>
              <td>
                <select
                  className="btn small"
                  aria-label={`Pass report ${nameOf(r)} on to a brand`}
                  value=""
                  onChange={(e) => {
                    const brand = brands.find((b) => b.id === Number(e.target.value));
                    if (!brand) return;
                    setError(null);
                    setPassing({ report: r, brand });
                  }}
                >
                  <option value="">Choose a brand</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <StatusSelect id={`unplaced-status-${r.id}`} label={`Status for report ${nameOf(r)}`} value={r.status} onChange={(s) => void setStatus(r, s)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {passing ? (
        <ConfirmDialog
          careful
          title={`Pass this report on to ${passing.brand.name}?`}
          confirmLabel="Pass it on"
          busyLabel="Passing on…"
          busy={busy}
          error={error}
          onConfirm={() => void passOn()}
          onCancel={() => setPassing(undefined)}
        >
          <p>
            Report {nameOf(passing.report)} moves to the reports of {passing.brand.name}, with its notes and photos. It can't be taken back, and it leaves this list.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
