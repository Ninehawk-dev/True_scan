import { Link, useNavigate } from 'react-router-dom';
import { Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PrintJob } from '../../lib/types';

export default function PartnerJobs() {
  const { account } = useSession();
  const navigate = useNavigate();
  const jobs = useLoad((signal) => request<PrintJob[]>('GET', '/api/partner/jobs', { signal }), []);

  return (
    <>
      <div className="banner">
        <span>
          Signed in as <b>{account?.company || account?.name || account?.username}</b> · printing partner. Scans, warranties and offers aren't
          available to printing partners.
        </span>
      </div>
      <PageHead title="Print jobs" description="Artwork and code runs brands have shared with you. Open a job to check the placement and download its print files." />
      <div className="panel scroll">
        {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
        {jobs.loading && !jobs.data ? <Loading /> : null}
        {jobs.data && jobs.data.length === 0 ? <Empty>No print jobs have been assigned to you yet.</Empty> : null}
        {jobs.data && jobs.data.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Brand</th>
                <th>Job</th>
                <th>Units</th>
                <th>Serials</th>
                <th>Due</th>
                <th>Files downloaded</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {jobs.data.map((j) => {
                const downloaded = new Set(j.downloads.map((d) => d.file)).size;
                return (
                  <tr key={j.id} className="link" onClick={() => navigate(`/partner/jobs/${j.id}`)}>
                    <td>{j.brand_name ?? '—'}</td>
                    <td>
                      <b>{j.name}</b>
                      <div className="small muted">{j.config_name}</div>
                    </td>
                    <td className="num">{formatNumber(j.quantity)}</td>
                    <td className="mono">
                      {j.first_serial} → {j.last_serial}
                    </td>
                    <td>{formatDate(j.due_on)}</td>
                    <td className="num">
                      {downloaded} of {j.files.length}
                    </td>
                    <td>
                      <Link className="btn small" to={`/partner/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
    </>
  );
}
