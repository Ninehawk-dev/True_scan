import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { StatusChip } from '../../components/JobAccounting';
import { Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import type { ArtworkConfig, PrintJob } from '../../lib/types';

function placementSummary(c: ArtworkConfig): string {
  const p = c.placement;
  return `Page ${p.page + 1} · x ${p.x_mm} · y ${p.y_mm} mm · ${p.size_mm} mm · ${p.rotation}°`;
}

export default function Bulk() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);
  const jobs = useLoad((signal) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, signal), [api]);
  const [uploadName, setUploadName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useAction();
  const newJobFor = params.get('newJob');

  // Old links ("create a print job from this artwork") now open the short label-run flow.
  if (newJobFor) return <Navigate to={`/brand/bulk/new?newJob=${encodeURIComponent(newJobFor)}`} replace />;

  async function submitUpload(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append('name', uploadName.trim());
    form.append('file', file);
    const created = await upload.run(() => api.postForm<ArtworkConfig>('/api/brand/artwork', form));
    if (created) navigate(`/brand/bulk/artwork/${created.id}`);
  }

  const configList = configs.data ?? [];

  return (
    <>
      <PageHead
        title="Bulk labels & artwork"
        description="Place the SecureCode on your packaging once, then every unit gets its own code in print-ready files."
        actions={
          <Link className="btn primary" to="/brand/bulk/new">
            New label run
          </Link>
        }
      />
      <div className="steps" aria-label="How bulk labels work">
        <span className={configList.length ? 'done' : 'on'}>Upload packaging PDF</span>
        <span className={configList.length ? 'on' : undefined}>Place the SecureCode</span>
        <span className={(jobs.data ?? []).length ? 'done' : undefined}>Create a label run and pick the vendor</span>
        <span className={(jobs.data ?? []).some((j) => j.status === 'closed') ? 'done' : undefined}>Vendor prints; you track it here</span>
      </div>
      <div className="stack">
        <section className="panel scroll" aria-labelledby="artwork-title">
          <header>
            <h3 id="artwork-title">Packaging artwork</h3>
            <span className="muted">PDF, up to 25 MB and 20 pages. Colours and sizes are never changed.</span>
          </header>
          <form className="inline" style={{ alignItems: 'flex-end', marginBottom: 12 }} onSubmit={submitUpload}>
            <div className="field">
              <label htmlFor="art-name">Name</label>
              <input id="art-name" value={uploadName} maxLength={120} onChange={(e) => setUploadName(e.target.value)} placeholder="e.g. Face Serum 30 ml carton v3" />
            </div>
            <div className="field">
              <label htmlFor="art-file">Artwork PDF</label>
              <input
                id="art-file"
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  setFile(chosen);
                  if (chosen && !uploadName.trim()) setUploadName(chosen.name.replace(/\.pdf$/i, ''));
                }}
              />
            </div>
            <div className="field" style={{ flex: '0 0 auto' }}>
              <button type="submit" className="btn primary" disabled={upload.busy || !file || !uploadName.trim()}>
                {upload.busy ? 'Uploading…' : 'Upload and place code'}
              </button>
            </div>
          </form>
          {upload.error ? (
            <p className="notice error" role="alert" style={{ marginBottom: 12 }}>
              {upload.error}
            </p>
          ) : null}
          {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
          {configs.loading && !configs.data ? <Loading /> : null}
          {configs.data && configList.length === 0 ? <Empty>No packaging artwork yet. Upload your print-ready PDF to start.</Empty> : null}
          {configList.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Artwork</th>
                  <th>Pages</th>
                  <th>SecureCode placement</th>
                  <th>Last change</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {configList.map((c) => (
                  <tr key={c.id} className="link" onClick={() => navigate(`/brand/bulk/artwork/${c.id}`)}>
                    <td>
                      <b>{c.name}</b>
                      <div className="small muted">{c.filename}</div>
                    </td>
                    <td className="num">{c.pages.length}</td>
                    <td className="mono">{placementSummary(c)}</td>
                    <td>
                      {formatDateTime(c.updated_at)}
                      <div className="small muted">{c.updated_by}</div>
                    </td>
                    <td>
                      <Link className="btn small" to={`/brand/bulk/artwork/${c.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <section className="panel scroll" aria-labelledby="jobs-title">
          <header>
            <h3 id="jobs-title">Label runs</h3>
          </header>
          {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
          {jobs.loading && !jobs.data ? <Loading /> : null}
          {jobs.data && jobs.data.length === 0 ? <Empty>
              No label runs yet. Press "New label run" above, then choose which of your <Link to="/brand/vendors">printing vendors</Link> prints it.
            </Empty> : null}
          {jobs.data && jobs.data.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Run</th>
                  <th>Units</th>
                  <th>Serials</th>
                  <th>Printing vendor</th>
                  <th>Status</th>
                  <th>Printed OK</th>
                  <th>Due</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.data.map((j) => (
                  <tr key={j.id} className="link" onClick={() => navigate(`/brand/bulk/jobs/${j.id}`)}>
                    <td>
                      <b>{j.name}</b>
                      <div className="small muted">{j.config_name}</div>
                    </td>
                    <td className="num">{formatNumber(j.quantity)}</td>
                    <td className="mono">
                      {j.first_serial} → {j.last_serial}
                    </td>
                    <td>{j.vendor_name ?? <span className="muted">Not assigned</span>}</td>
                    <td>
                      <StatusChip job={j} />
                    </td>
                    <td className="num">{j.counts ? `${formatNumber(j.counts.printed_ok)} of ${formatNumber(j.counts.assigned)}` : <span className="muted">—</span>}</td>
                    <td>{formatDate(j.due_on)}</td>
                    <td>
                      <Link className="btn small" to={`/brand/bulk/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                      {j.product?.name ? (
                        <Link className="btn small" to={`/brand/bulk/new?product=${encodeURIComponent(j.product.name)}`} onClick={(e) => e.stopPropagation()}>
                          Run again
                        </Link>
                      ) : null}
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
