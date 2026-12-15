import { Link, useNavigate } from 'react-router-dom';
import { StatusChip } from '../../components/JobAccounting';
import { Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PrintJob } from '../../lib/types';

export default function VendorJobs() {
  const { account } = useSession();
  const navigate = useNavigate();
  const jobs = useLoad((signal) => request<PrintJob[]>('GET', '/api/vendor/jobs', { signal }), []);

  return (
    <>
      <div className="banner">
        <span>
          Signed in as <b>{account?.vendor_name || account?.name || account?.username}</b> · printing vendor. Scans, warranties and offers aren't
          available to printing vendors.
        </span>
      </div>
      <PageHead
        title="Print jobs"
        description="Label runs brands have offered you. Accept a job with one of your approved presses, print it, then say what happened to every label."
      />
      <div className="panel scroll">
        {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
        {jobs.loading && !jobs.data ? <Loading /> : null}
        {jobs.data && jobs.data.length === 0 ? <Empty>No print jobs have been offered to you yet.</Empty> : null}
        {jobs.data && jobs.data.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Brand</th>
                <th>Job</th>
                <th>Status</th>
                <th>Units</th>
                <th>Still to declare</th>
                <th>Due</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.data.map((j) => (
                <tr key={j.id} className="link" onClick={() => navigate(`/vendor/jobs/${j.id}`)}>
                  <td>{j.brand_name ?? '—'}</td>
                  <td>
                    <b>{j.name}</b>
                    <div className="small muted mono">
                      {j.first_serial} → {j.last_serial}
                    </div>
                  </td>
                  <td>
                    <StatusChip job={j} />
                  </td>
                  <td className="num">{formatNumber(j.quantity)}</td>
                  <td className="num">{j.counts ? formatNumber(j.counts.pending) : <span className="muted">—</span>}</td>
                  <td>{formatDate(j.due_on)}</td>
                  <td>
                    <Link className="btn small" to={`/vendor/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </>
  );
}
