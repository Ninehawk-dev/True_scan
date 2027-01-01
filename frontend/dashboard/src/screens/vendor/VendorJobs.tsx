import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { StatusChip } from '../../components/JobAccounting';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { byDueDate, isOverdue, jobMatches, vendorGroup } from '../../lib/jobs';
import type { PrintJob } from '../../lib/types';

const SHOW: Record<string, { label: string; is(job: PrintJob): boolean }> = {
  all: { label: 'All print jobs', is: () => true },
  offered: { label: 'To accept', is: (j) => vendorGroup(j) === 'offered' },
  printing: { label: 'Printing now', is: (j) => vendorGroup(j) === 'printing' },
  ready: { label: 'Ready to close', is: (j) => vendorGroup(j) === 'ready' },
  late: { label: 'Past due', is: isOverdue },
  closed: { label: 'Closed', is: (j) => vendorGroup(j) === 'closed' },
};

/** Open jobs first, what is due first on top; the closed ones after them, newest first. */
function inOrder(a: PrintJob, b: PrintJob): number {
  const closed = Number(a.status === 'closed') - Number(b.status === 'closed');
  if (closed !== 0) return closed;
  return a.status === 'closed' ? (a.created_at < b.created_at ? 1 : -1) : byDueDate(a, b);
}

export default function VendorJobs() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const jobs = useLoad((signal) => request<PrintJob[]>('GET', '/api/vendor/jobs', { signal }), []);
  const show = params.get('show') ?? 'all';
  const find = params.get('q') ?? '';
  const all = jobs.data ?? [];
  const found = [...all].sort(inOrder).filter((j) => (SHOW[show] ?? SHOW.all)?.is(j) && jobMatches(j, find));

  function filter(key: string, value: string) {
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
      <PageHead title="Print jobs" description="Jobs brands have offered you. Accept a job on an approved press, print it, then say what happened to every label." />
      <div className="panel">
        {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
        {jobs.loading && !jobs.data ? <Loading /> : null}
        {jobs.data && all.length === 0 ? <Empty>No print jobs have been offered to you yet. They appear here when a brand you work with offers one.</Empty> : null}
        {all.length > 0 ? (
          <div className="filters">
            <input className="grow" type="search" aria-label="Find a print job" placeholder="Job, brand, product, batch or serial number" value={find} onChange={(e) => filter('q', e.target.value)} />
            <select aria-label="Which print jobs" value={SHOW[show] ? show : 'all'} onChange={(e) => filter('show', e.target.value)}>
              {Object.entries(SHOW).map(([key, { label }]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>
        ) : null}
        {all.length > 0 && found.length === 0 ? (
          <Empty>
            No print job matches.{' '}
            <button type="button" className="link-btn" onClick={() => setParams({}, { replace: true })}>
              Show all
            </button>
          </Empty>
        ) : null}
        {found.length > 0 ? (
          <div className="scroll">
            <table className="cards">
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Status</th>
                  <th>Brand</th>
                  <th>Labels</th>
                  <th>Still to declare</th>
                  <th>Due</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {found.map((j) => (
                  <tr key={j.id} className="link" onClick={() => navigate(`/vendor/jobs/${j.id}`)}>
                    <td className="wrap">
                      <b>{j.name}</b>
                      <div className="small muted mono">
                        {j.first_serial} → {j.last_serial}
                      </div>
                    </td>
                    <td>
                      <StatusChip job={j} reader="vendor" />
                    </td>
                    <td className="wrap narrow" data-label="Brand">
                      {j.brand_name ?? '—'}
                    </td>
                    <td className="num" data-label="Labels">
                      {formatNumber(j.quantity)}
                    </td>
                    <td className="num" data-label="Still to declare">
                      {j.counts && j.status !== 'closed' ? formatNumber(j.counts.pending) : <span className="muted">—</span>}
                    </td>
                    <td data-label="Due">
                      {formatDate(j.due_on)} {isOverdue(j) ? <Chip tone="bad">Past due</Chip> : null}
                    </td>
                    <td>
                      <Link className="btn small" to={`/vendor/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </>
  );
}
