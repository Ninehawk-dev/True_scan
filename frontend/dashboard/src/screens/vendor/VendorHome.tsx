import { Link } from 'react-router-dom';
import { StatusChip } from '../../components/JobAccounting';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Press, PrintJob } from '../../lib/types';

/** A job that has no labels left to declare and is still open: the vendor only has to close it. */
export const readyToClose = (j: PrintJob) => !j.legacy && (j.status === 'accepted' || j.status === 'in_progress') && j.counts !== null && j.counts.pending === 0;

function Tile({ label, value, note, to, tone }: { label: string; value: number; note: string; to?: string; tone?: 'warn' }) {
  const body = (
    <>
      <span className="k">{label}</span>
      <span className="v" style={{ color: tone === 'warn' && value > 0 ? 'var(--warn)' : undefined }}>
        {formatNumber(value)}
      </span>
      <span className="d">{note}</span>
    </>
  );
  return to ? (
    <Link className="kpi" to={to} style={{ textDecoration: 'none', color: 'inherit' }}>
      {body}
    </Link>
  ) : (
    <div className="kpi">{body}</div>
  );
}

function JobList({ title, hint, jobs }: { title: string; hint: string; jobs: PrintJob[] }) {
  if (jobs.length === 0) return null;
  return (
    <section className="panel" style={{ marginTop: 14 }}>
      <header>
        <h3>{title}</h3>
        <span className="muted">{hint}</span>
      </header>
      <div className="list">
        {jobs.map((j) => (
          <div key={j.id}>
            <span>
              <Link to={`/vendor/jobs/${j.id}`}>
                <b>{j.name}</b>
              </Link>
              <span className="small muted">
                {' '}
                · {j.brand_name ?? 'brand'} · {formatNumber(j.quantity)} units
                {j.counts && !j.legacy && j.status !== 'offered' ? ` · ${formatNumber(j.counts.pending)} still to declare` : ''}
                {j.due_on ? ` · due ${formatDate(j.due_on)}` : ''}
              </span>
            </span>
            <StatusChip job={j} />
          </div>
        ))}
      </div>
    </section>
  );
}

export default function VendorHome() {
  const { account, grants } = useSession();
  const jobs = useLoad((signal) => request<PrintJob[]>('GET', '/api/vendor/jobs', { signal }), []);
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/vendor/presses', { signal }), []);
  const canAccept = grants('job:accept');

  const all = jobs.data ?? [];
  const toAccept = all.filter((j) => j.status === 'offered');
  const printing = all.filter((j) => (j.status === 'accepted' || j.status === 'in_progress') && !readyToClose(j));
  const closeable = all.filter(readyToClose);
  const pending = (presses.data ?? []).filter((p) => p.status === 'pending');
  const rejected = (presses.data ?? []).filter((p) => p.status === 'rejected');
  // Only claim "no approved press" once the list has actually loaded.
  const noApproved = presses.data !== undefined && !presses.data.some((p) => p.status === 'approved');
  const toDeclare = printing.concat(closeable).reduce((n, j) => n + (j.counts?.pending ?? 0), 0);
  const overdue = all.filter((j) => j.status !== 'closed' && j.due_on && j.due_on.slice(0, 10) < new Date().toISOString().slice(0, 10));
  const loading = (jobs.loading && !jobs.data) || (presses.loading && !presses.data);
  const nothingOpen = jobs.data && toAccept.length + printing.length + closeable.length === 0;

  return (
    <>
      <div className="banner">
        <span>
          Signed in as <b>{account?.vendor_name || account?.name || account?.username}</b> · printing vendor. Scans, warranties and offers aren't available
          to printing vendors.
        </span>
      </div>
      <PageHead title="Home" description="What needs you today: jobs to accept, labels still to declare, jobs ready to close, and press approvals." />
      {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
      {loading ? <Loading /> : null}
      {jobs.data ? (
        <>
          {canAccept && noApproved ? (
            <p className="notice warn" style={{ marginBottom: 14 }}>
              {pending.length > 0
                ? 'Your press is waiting for approval. You can accept jobs once it is approved.'
                : 'You have no approved press yet, so you can’t accept a job.'}{' '}
              <Link to="/vendor/presses">Open presses</Link>
            </p>
          ) : null}
          {rejected.length > 0 ? (
            <p className="notice error" style={{ marginBottom: 14 }}>
              {rejected.length === 1 ? `${rejected[0]?.name} was not approved` : `${rejected.length} presses were not approved`}.{' '}
              <Link to="/vendor/presses">See why and send again</Link>
            </p>
          ) : null}
          <div className="kpis">
            <Tile label="To accept" value={toAccept.length} note={toAccept.length === 1 ? 'job offered to you' : 'jobs offered to you'} tone="warn" />
            <Tile label="Printing now" value={printing.length} note={`${formatNumber(toDeclare)} labels still to declare`} />
            <Tile label="Ready to close" value={closeable.length} note="every label declared" tone="warn" />
            <Tile label="Presses awaiting approval" value={pending.length} note="with the platform admin" to="/vendor/presses" />
            <Tile label="Past due" value={overdue.length} note="open jobs past their date" tone="warn" />
          </div>
          {nothingOpen ? (
            <section className="panel" style={{ marginTop: 14 }}>
              <Empty>
                {all.length === 0 ? 'No print jobs have been offered to you yet. They appear here when a brand you work with offers one.' : 'Nothing is open right now. All your jobs are closed.'}
              </Empty>
            </section>
          ) : null}
          <JobList title="To accept" hint={canAccept ? 'Choose an approved press to accept' : 'Waiting for a vendor admin to accept'} jobs={toAccept} />
          <JobList title="Printing now" hint="Download, print, then declare every label" jobs={printing} />
          <JobList title="Ready to close" hint="Every label is accounted for" jobs={closeable} />
          {all.length > 0 ? (
            <p className="small muted" style={{ marginTop: 12 }}>
              <Link to="/vendor/jobs">All print jobs</Link> {overdue.length > 0 ? <Chip tone="warn">{overdue.length} past due</Chip> : null}
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
}
