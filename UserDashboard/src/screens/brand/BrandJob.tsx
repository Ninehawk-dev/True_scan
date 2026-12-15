import { Link, useParams } from 'react-router-dom';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PrintJob, TeamMember } from '../../lib/types';

export default function BrandJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const api = useBrandApi();
  const toast = useToast();
  const { isBrandAdmin } = useSession();
  const job = useLoad((signal) => api.get<PrintJob>(`/api/brand/print-jobs/${jobId}`, undefined, signal), [api, jobId]);
  const team = useLoad((signal) => (isBrandAdmin ? api.get<TeamMember[]>('/api/brand/team', undefined, signal) : Promise.resolve([])), [api, isBrandAdmin]);
  const partners = (team.data ?? []).filter((m) => m.role === 'partner');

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
              </span>
            </>
          ) : undefined
        }
        actions={
          j ? (
            <Link className="btn" to={`/brand/bulk/artwork/${j.config_id}`}>
              Adjust artwork placement
            </Link>
          ) : undefined
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      {!j && job.loading ? <Loading /> : null}
      {j ? (
        <div className="grid split">
          <div className="stack">
            <PrintFiles
              job={j}
              download={async (index) => {
                const file = j.files[index];
                await api.download(`/api/brand/print-jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
                job.reload();
              }}
            />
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
              <dt>Created</dt>
              <dd>
                {formatDateTime(j.created_at)} by {j.created_by}
              </dd>
            </dl>
            <div className="field">
              <label htmlFor="job-partner-edit">Printing partner</label>
              <select
                id="job-partner-edit"
                value={j.partner_account_id ?? ''}
                disabled={!isBrandAdmin}
                onChange={(e) => void update({ partner_account_id: e.target.value ? Number(e.target.value) : null })}
              >
                <option value="">Not assigned</option>
                {j.partner_account_id !== null && !partners.some((p) => p.id === j.partner_account_id) ? (
                  <option value={j.partner_account_id}>{j.partner_name ?? 'Current partner'}</option>
                ) : null}
                {partners.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.company || p.name || p.username}
                  </option>
                ))}
              </select>
              <span className="hint">The partner sees this job, can adjust its artwork placement and download its print files. Nothing else.</span>
            </div>
            <div className="field">
              <label htmlFor="job-due-edit">Due</label>
              <input id="job-due-edit" type="date" defaultValue={j.due_on ?? ''} onBlur={(e) => e.target.value !== (j.due_on ?? '') && void update({ due_on: e.target.value || null })} />
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
