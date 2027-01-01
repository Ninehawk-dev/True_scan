import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusChip } from '../../components/JobAccounting';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber, plural } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { byDueDate, isOverdue, vendorGroup } from '../../lib/jobs';
import { useSession } from '../../lib/session';
import type { Press, PrintJob } from '../../lib/types';

function Tile({ label, value, note, to, tone }: { label: string; value: number; note: string; to: string; tone?: 'warn' }) {
  return (
    <Link className="kpi" to={to} style={{ textDecoration: 'none', color: 'inherit' }}>
      <span className="k">{label}</span>
      <span className="v" style={{ color: tone === 'warn' && value > 0 ? 'var(--warn)' : undefined }}>
        {formatNumber(value)}
      </span>
      <span className="d">{note}</span>
    </Link>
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
        {[...jobs].sort(byDueDate).map((j) => (
          <div key={j.id}>
            <span>
              <Link to={`/vendor/jobs/${j.id}`}>
                <b>{j.name}</b>
              </Link>
              <span className="small muted">
                {' '}
                · {j.brand_name ?? 'brand'} · {plural(j.quantity, 'label')}
                {j.counts && !j.legacy && j.status !== 'offered' ? ` · ${formatNumber(j.counts.pending)} still to declare` : ''}
                {j.due_on ? ` · due ${formatDate(j.due_on)}` : ''}
              </span>
            </span>
            <span>
              {isOverdue(j) ? <Chip tone="bad">Past due</Chip> : null} <StatusChip job={j} reader="vendor" />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Which approvals this person has already been told about, in this browser. */
const SEEN_KEY = 'userdashboard.seenPresses';

function readSeen(): number[] {
  try {
    const held: unknown = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]');
    return Array.isArray(held) ? held.filter((id): id is number => typeof id === 'number') : [];
  } catch {
    return [];
  }
}

export default function VendorHome() {
  const { account, grants } = useSession();
  const jobs = useLoad((signal) => request<PrintJob[]>('GET', '/api/vendor/jobs', { signal }), []);
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/vendor/presses', { signal }), []);
  const [seen, setSeen] = useState(readSeen);
  const canAccept = grants('job:accept');

  const all = jobs.data ?? [];
  const toAccept = all.filter((j) => vendorGroup(j) === 'offered');
  const printing = all.filter((j) => vendorGroup(j) === 'printing');
  const closeable = all.filter((j) => vendorGroup(j) === 'ready');
  const pending = (presses.data ?? []).filter((p) => p.status === 'pending');
  const rejected = (presses.data ?? []).filter((p) => p.status === 'rejected');
  const approved = (presses.data ?? []).filter((p) => p.status === 'approved');
  // Good news is told for two weeks, or until it is put away; after that it is old.
  const fresh = approved.filter((p) => p.decided_at && Date.parse(p.decided_at) > Date.now() - 14 * 86_400_000 && !seen.includes(p.id));
  // Only claim "no approved press" once the list has actually loaded.
  const noApproved = presses.data !== undefined && approved.length === 0;
  const toDeclare = printing.reduce((n, j) => n + (j.counts?.pending ?? 0), 0);
  const overdue = all.filter(isOverdue);
  const loading = (jobs.loading && !jobs.data) || (presses.loading && !presses.data);
  const nothingOpen = jobs.data && toAccept.length + printing.length + closeable.length === 0;

  function putAway() {
    const next = [...new Set([...seen, ...fresh.map((p) => p.id)])];
    setSeen(next);
    try {
      localStorage.setItem(SEEN_KEY, JSON.stringify(next));
    } catch {
      // Private browsing: it is told again next time.
    }
  }

  return (
    <>
      {jobs.data && all.length === 0 ? (
        <div className="banner">
          <span>
            Signed in as <b>{account?.vendor_name || account?.name || account?.username}</b>, a printing vendor. You see only the jobs brands offer you, not their scans, warranties or offers.
          </span>
        </div>
      ) : null}
      <PageHead title="Home" description="What needs you today. What is due first is on top." />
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
          {canAccept && fresh.length > 0 ? (
            <p className="notice ok" style={{ marginBottom: 14 }}>
              {fresh.map((p) => p.name).join(', ')} {fresh.length === 1 ? 'is' : 'are'} approved. You can accept jobs on {fresh.length === 1 ? 'it' : 'them'}.{' '}
              <button type="button" className="link-btn" onClick={putAway}>
                OK
              </button>
            </p>
          ) : null}
          {rejected.length > 0 ? (
            <p className="notice error" style={{ marginBottom: 14 }}>
              {rejected.length === 1 ? `${rejected[0]?.name} was not approved` : `${rejected.length} presses were not approved`}.{' '}
              <Link to="/vendor/presses">{canAccept ? 'See why and send again' : 'See why'}</Link>
            </p>
          ) : null}
          <div className="kpis">
            <Tile label="To accept" value={toAccept.length} note={toAccept.length === 1 ? 'job offered to you' : 'jobs offered to you'} to="/vendor/jobs?show=offered" tone="warn" />
            <Tile label="Printing now" value={printing.length} note={`${plural(toDeclare, 'label')} still to declare`} to="/vendor/jobs?show=printing" />
            <Tile label="Ready to close" value={closeable.length} note="every label declared" to="/vendor/jobs?show=ready" tone="warn" />
            <Tile label="Presses awaiting approval" value={pending.length} note="with the platform admin" to="/vendor/presses" />
            <Tile label="Past due" value={overdue.length} note="open jobs past their date" to="/vendor/jobs?show=late" tone="warn" />
          </div>
          {nothingOpen ? (
            <section className="panel" style={{ marginTop: 14 }}>
              <Empty>
                {all.length === 0 ? 'No print jobs have been offered to you yet. They appear here when a brand you work with offers one.' : 'Nothing is open right now. All your jobs are closed.'}
              </Empty>
            </section>
          ) : null}
          <JobList title="To accept" hint={canAccept ? 'Open a job to see it and accept it' : 'Waiting for a vendor admin to accept'} jobs={toAccept} />
          <JobList title="Printing now" hint={grants('job:download') ? 'Download, print, then declare every label' : 'Report spoiled labels here'} jobs={printing} />
          <JobList title="Ready to close" hint={grants('job:close') ? 'Every label is declared' : 'Every label is declared. A vendor admin closes the job'} jobs={closeable} />
          {all.length > 0 ? (
            <p className="small muted" style={{ marginTop: 12 }}>
              <Link to="/vendor/jobs">All print jobs</Link>
            </p>
          ) : null}
        </>
      ) : null}
    </>
  );
}
