import { useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import ArtworkUpload from '../../components/ArtworkUpload';
import { StatusChip } from '../../components/JobAccounting';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatDate, formatDateTime, formatNumber, plural } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import { isFinished, isOverdue, jobMatches, printsItself } from '../../lib/jobs';
import type { ArtworkConfig, PrintJob } from '../../lib/types';

/** From this many jobs on, a search box comes above them. */
const MANY_JOBS = 6;
const PAGE = 25;

function placementSummary(c: ArtworkConfig): string {
  const p = c.placement;
  return `${c.pages.length > 1 ? `Page ${p.page + 1}, ` : ''}${p.x_mm} mm from left, ${p.y_mm} mm from top`;
}

/** What is still to be done comes first: the jobs themselves. */
function Jobs({ jobs }: { jobs: PrintJob[] }) {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [shown, setShown] = useState(PAGE);
  const find = params.get('q') ?? '';
  const show = params.get('show') ?? 'all';
  const found = jobs.filter((j) => jobMatches(j, find) && (show === 'open' ? !isFinished(j) && !j.legacy : show === 'done' ? isFinished(j) : show === 'late' ? isOverdue(j) : true));

  function filter(key: string, value: string) {
    setShown(PAGE);
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (value && value !== 'all') next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  }

  return (
    <>
      {jobs.length >= MANY_JOBS || find || show !== 'all' ? (
        <div className="filters">
          <input className="grow" type="search" aria-label="Find a print job" placeholder="Job, product, batch, vendor or serial number" value={find} onChange={(e) => filter('q', e.target.value)} />
          <select aria-label="Which print jobs" value={show} onChange={(e) => filter('show', e.target.value)}>
            <option value="all">All print jobs</option>
            <option value="open">Still open</option>
            <option value="late">Past due</option>
            <option value="done">Finished</option>
          </select>
        </div>
      ) : null}
      {found.length === 0 ? (
        <Empty>
          No print job matches.{' '}
          <button type="button" className="link-btn" onClick={() => setParams({}, { replace: true })}>
            Show all
          </button>
        </Empty>
      ) : (
        <div className="scroll">
          <table className="cards">
            <thead>
              <tr>
                <th>Print job</th>
                <th>Labels</th>
                <th>Who prints</th>
                <th>Status</th>
                <th>Printed OK</th>
                <th>Due</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {found.slice(0, shown).map((j) => (
                <tr key={j.id} className="link" onClick={() => navigate(`/brand/bulk/jobs/${j.id}`)}>
                  <td className="wrap">
                    <b>{j.name}</b>
                    <div className="small muted">
                      {j.product?.batch_no ? `Batch ${j.product.batch_no} · ` : ''}
                      {j.config_name}
                    </div>
                  </td>
                  <td data-label="Labels">
                    {formatNumber(j.quantity)}
                    <div className="small muted mono">
                      {j.first_serial}
                      <br />→ {j.last_serial}
                    </div>
                  </td>
                  <td className="wrap narrow" data-label="Who prints">
                    {j.vendor_name ?? <span className="muted">{printsItself(j) ? 'You' : 'Not chosen yet'}</span>}
                  </td>
                  <td>
                    <StatusChip job={j} />
                  </td>
                  <td className="num" data-label="Printed OK">
                    {j.counts ? `${formatNumber(j.counts.printed_ok)} of ${formatNumber(j.counts.assigned)}` : <span className="muted">—</span>}
                  </td>
                  <td data-label="Due">
                    {formatDate(j.due_on)}
                    {isOverdue(j) ? (
                      <div style={{ marginTop: 3 }}>
                        <Chip tone="bad">Past due</Chip>
                      </div>
                    ) : null}
                  </td>
                  <td>
                    <div className="grid" style={{ gap: 6, justifyItems: 'start' }}>
                      <Link className="btn small" to={`/brand/bulk/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                      {j.product?.name ? (
                        <Link className="btn small" to={`/brand/bulk/new?job=${j.id}`} onClick={(e) => e.stopPropagation()}>
                          Print again
                        </Link>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {found.length > shown ? (
        <div className="pager">
          <span className="small muted">
            {shown} of {plural(found.length, 'print job')}
          </span>
          <button type="button" className="btn small" onClick={() => setShown(shown + PAGE)}>
            Show more
          </button>
        </div>
      ) : null}
    </>
  );
}

export default function Bulk() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);
  const jobs = useLoad((signal) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, signal), [api]);
  const artworkPanel = useRef<HTMLElement>(null);
  const [uploading, setUploading] = useState(params.get('upload') !== null);
  const newJobFor = params.get('newJob');

  // Old links ("create a print job from this artwork") now open the short form.
  if (newJobFor) return <Navigate to={`/brand/bulk/new?newJob=${encodeURIComponent(newJobFor)}`} replace />;

  const configList = configs.data ?? [];
  const jobList = jobs.data ?? [];
  const openJobs = (c: ArtworkConfig) => c.open_jobs?.length ?? 0;

  return (
    <>
      <PageHead
        title="Print jobs & artwork"
        description="Place the SecureCode on your label once, then every label gets its own code in print-ready files."
        actions={
          <>
            {jobList.length > 0 && configList.length > 0 ? (
              <button type="button" className="btn" onClick={() => artworkPanel.current?.focus()}>
                Go to artwork
              </button>
            ) : null}
            <Link className="btn primary" to="/brand/bulk/new">
              New print job
            </Link>
          </>
        }
      />
      {jobs.data && configs.data && jobList.length === 0 ? (
        <div className="steps" aria-label="How a print job works">
          <span className={configList.length ? 'done' : 'on'}>Upload the label's PDF</span>
          <span className={configList.length ? 'on' : undefined}>Create a print job</span>
          <span>A printing vendor prints it, or you do</span>
          <span>Say what was printed, and the codes are on</span>
        </div>
      ) : null}
      <div className="stack">
        <section className="panel" aria-labelledby="jobs-title">
          <header>
            <h3 id="jobs-title">Print jobs</h3>
            {jobList.length > 0 ? <span className="muted">{plural(jobList.filter((j) => !isFinished(j) && !j.legacy).length, 'job')} still open</span> : null}
          </header>
          {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
          {jobs.loading && !jobs.data ? <Loading /> : null}
          {jobs.data && jobList.length === 0 ? <Empty>No print jobs yet. Press “New print job”: it asks for the product, the batch and the label's PDF.</Empty> : null}
          {jobList.length > 0 ? <Jobs jobs={jobList} /> : null}
        </section>

        <section className="panel" ref={artworkPanel} tabIndex={-1} aria-labelledby="artwork-title">
          <header>
            <h3 id="artwork-title">Artwork</h3>
            {uploading ? null : (
              <button type="button" className="btn small" onClick={() => setUploading(true)}>
                Upload artwork
              </button>
            )}
          </header>
          {uploading ? <ArtworkUpload onCancel={() => setUploading(false)} onDone={(created) => navigate(`/brand/bulk/artwork/${created.id}`)} /> : null}
          {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
          {configs.loading && !configs.data ? <Loading /> : null}
          {configs.data && configList.length === 0 && !uploading ? <Empty>No artwork yet. Upload the print-ready PDF of your label, here or while you make a print job.</Empty> : null}
          {configList.length > 0 ? (
            <div className="scroll">
              <table className="cards">
                <thead>
                  <tr>
                    <th>Artwork</th>
                    <th>Label size</th>
                    <th>Place of the code</th>
                    <th>Open jobs</th>
                    <th>Last change</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {configList.map((c) => (
                    <tr key={c.id} className="link" onClick={() => navigate(`/brand/bulk/artwork/${c.id}`)}>
                      <td className="wrap">
                        <b>{c.name}</b>
                        <div className="small muted wrap-any">{c.filename}</div>
                      </td>
                      <td data-label="Label size">
                        {c.pages[c.placement.page]?.width_mm} × {c.pages[c.placement.page]?.height_mm} mm
                        {c.pages.length > 1 ? <div className="small muted">{c.pages.length} pages</div> : null}
                      </td>
                      <td className="wrap narrow" data-label="Place of the code">
                        {placementSummary(c)}
                      </td>
                      <td className="num" data-label="Open jobs">
                        {openJobs(c) || <span className="muted">None</span>}
                      </td>
                      <td data-label="Last change">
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
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
