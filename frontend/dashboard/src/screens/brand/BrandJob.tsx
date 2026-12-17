import { Link, useParams } from 'react-router-dom';
import DeclareLabels from '../../components/DeclareLabels';
import { CountTiles, DeclarationLog, StatusChip } from '../../components/JobAccounting';
import JobStepper from '../../components/JobStepper';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import VendorSelect from '../../components/VendorSelect';
import { errorText } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { JobCounts, PrintJob } from '../../lib/types';

export default function BrandJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const api = useBrandApi();
  const toast = useToast();
  const { isBrandAdmin } = useSession();
  const job = useLoad((signal) => api.get<PrintJob>(`/api/brand/print-jobs/${jobId}`, undefined, signal), [api, jobId]);

  async function update(changes: Record<string, unknown>) {
    try {
      const updated = await api.patch<PrintJob>(`/api/brand/print-jobs/${jobId}`, changes);
      job.setData(() => updated);
      toast('Job updated');
    } catch (err) {
      toast(errorText(err));
    }
  }

  const j = job.data;
  const closed = j?.status === 'closed';
  // A job with no vendor is printed by the brand itself, so the brand is the one who declares it.
  const ownLabels = j !== null && j !== undefined && j.vendor_id === null;
  // Once a vendor has accepted, the job stays with them: reassigning would strand their records.
  const canReassign = isBrandAdmin && (j?.status === 'draft' || j?.status === 'offered');
  return (
    <>
      <PageHead
        title={j ? j.name : 'Print job'}
        description={
          j ? (
            <>
              <Link to="/brand/bulk">Bulk labels &amp; artwork</Link> · {formatNumber(j.quantity)} units ·{' '}
              <span className="mono">
                {j.first_serial} → {j.last_serial}
              </span>{' '}
              · <StatusChip job={j} />
            </>
          ) : undefined
        }
        actions={
          j ? (
            <>
              <Link className="btn primary" to={`/brand/bulk/new?product=${encodeURIComponent(j.product.name)}`}>
                Run again
              </Link>
              {closed ? null : (
                <Link className="btn" to={`/brand/bulk/artwork/${j.config_id}`}>
                  Adjust artwork placement
                </Link>
              )}
            </>
          ) : undefined
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      {!j && job.loading ? <Loading /> : null}
      {j ? (
        <>
          {j.legacy ? null : <JobStepper job={j} perspective="brand" />}
          {j.needs_attention ? (
            <p className="notice error" role="alert" style={{ marginBottom: 14 }}>
              {formatNumber(j.reconciliation?.unaccounted ?? j.counts?.unaccounted ?? 0)} labels were never accounted for when {j.vendor_name ?? 'the vendor'} closed
              this job. They have been switched off, so a scan of one will not verify. Ask the vendor what happened to them.
            </p>
          ) : null}
          {j.legacy ? (
            <p className="notice warn" style={{ marginBottom: 14 }}>
              This job was made before label accounting existed, so it has no printed / rejected counts.
            </p>
          ) : null}
          {j.counts ? (
            <div style={{ marginBottom: 14 }}>
              <CountTiles counts={j.counts} closed={closed} />
              <p className="small muted">
                <button type="button" className="link-btn" onClick={job.reload}>
                  Refresh counts
                </button>{' '}
                · {ownLabels ? 'Updated as you declare what was printed.' : `Updated as ${j.vendor_name ?? 'the vendor'} declares what was printed.`}
              </p>
            </div>
          ) : null}
          {ownLabels && !j.legacy && !closed ? (
            <div style={{ marginBottom: 14 }}>
              {isBrandAdmin ? (
                <DeclareLabels
                  job={j}
                  allowed={['printed_ok', 'rejected', 'voided', 'unused_returned']}
                  send={(body) => api.post<{ counts: JobCounts }>(`/api/brand/print-jobs/${jobId}/declarations`, body)}
                  onDone={job.reload}
                  footnote="You are printing these labels yourself, so you say what was printed. A label's code only becomes active once you declare it printed OK, and until then a scan of it will not pass. Download the print file first. Declaring is permanent and logged."
                />
              ) : (
                <p className="notice warn">Only a brand admin can declare these labels printed. Until they do, a scan of them will not pass.</p>
              )}
            </div>
          ) : null}
          <div className="grid split">
            <div className="stack">
              <DeclarationLog declarations={j.declarations} />
              {closed ? null : (
                <PrintFiles
                  job={j}
                  download={async (index) => {
                    const file = j.files[index];
                    await api.download(`/api/brand/print-jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
                    job.reload();
                  }}
                  downloadAll={async () => {
                    await api.downloadZips(`/api/brand/print-jobs/${jobId}/files.zip`, `${j.name}_files.zip`);
                    job.reload();
                  }}
                />
              )}
              <DownloadLog downloads={j.downloads} />
            </div>
            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="job-details-title">
              <h3 id="job-details-title">Job details</h3>
              <dl className="kv">
                <dt>Product</dt>
                <dd>
                  {j.product.name}
                  {j.product.volume ? ` · ${j.product.volume}` : ''}
                </dd>
                <dt>Batch</dt>
                <dd className="mono">{j.product.batch_no}</dd>
                <dt>Expiry</dt>
                <dd>{formatDate(j.product.expiry_date)}</dd>
                <dt>Artwork</dt>
                <dd>
                  <Link to={`/brand/bulk/artwork/${j.config_id}`}>{j.config_name}</Link>
                </dd>
                <dt>Press</dt>
                <dd>{j.press_name ?? <span className="muted">Not chosen yet</span>}</dd>
                <dt>Created</dt>
                <dd>
                  {formatDateTime(j.created_at)} by {j.created_by}
                </dd>
              </dl>
              <VendorSelect
                id="job-vendor-edit"
                value={j.vendor_id}
                disabled={!canReassign}
                current={{ id: j.vendor_id, name: j.vendor_name }}
                onChange={(vendorId) => void update({ vendor_id: vendorId })}
              />
              <span className="hint">
                {canReassign
                  ? 'The vendor sees this job once you offer it, and can accept it with one of their approved presses. You can change the vendor until they accept.'
                  : j.vendor_name
                    ? `${j.vendor_name} has accepted this job, so it stays with them.`
                    : 'Only a brand admin can offer a job to a vendor.'}
              </span>
              <div className="field">
                <label htmlFor="job-due-edit">Due</label>
                <input id="job-due-edit" type="date" defaultValue={j.due_on ?? ''} onBlur={(e) => e.target.value !== (j.due_on ?? '') && void update({ due_on: e.target.value || null })} />
              </div>
            </section>
          </div>
        </>
      ) : null}
    </>
  );
}
