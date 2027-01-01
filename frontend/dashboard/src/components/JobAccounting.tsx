import { formatDateTime, formatNumber, plural } from '../lib/format';
import { isFinished, printsItself } from '../lib/jobs';
import type { Declaration, JobCounts, JobStatus, Outcome, PrintJob } from '../lib/types';
import { Chip, Empty, type Tone } from './ui';

export const STATUS_LABELS: Record<JobStatus, string> = {
  draft: 'Not assigned',
  offered: 'Waiting for vendor',
  accepted: 'Accepted',
  in_progress: 'Printing',
  closed: 'Closed',
};

const STATUS_TONES: Record<JobStatus, Tone> = {
  draft: 'neutral',
  offered: 'warn',
  accepted: 'neutral',
  in_progress: 'warn',
  closed: 'ok',
};

type ChipJob = Pick<PrintJob, 'status' | 'legacy' | 'needs_attention' | 'vendor_id' | 'counts'> & Partial<Pick<PrintJob, 'downloads' | 'declarations'>>;

/** `reader` is who looks at it: "Waiting for vendor" tells a vendor nothing, so for them it says what to do. */
export function StatusChip({ job, reader }: { job: ChipJob; reader?: 'vendor' }) {
  if (job.status === 'closed' && job.needs_attention) return <Chip tone="bad">Closed · needs attention</Chip>;
  if (printsItself(job)) return isFinished(job) ? <Chip tone="ok">All declared</Chip> : <Chip tone="warn">Printing yourself</Chip>;
  const label = reader === 'vendor' && job.status === 'offered' ? 'Offered to you' : (STATUS_LABELS[job.status] ?? job.status);
  return <Chip tone={STATUS_TONES[job.status] ?? 'neutral'}>{label}</Chip>;
}

export const OUTCOME_LABELS: Record<Outcome | 'unaccounted', string> = {
  printed_ok: 'Printed OK',
  rejected: 'Rejected',
  voided: 'Voided',
  unused_returned: 'Unused, returned',
  unaccounted: 'Unaccounted',
};

/** How many labels of a job are printed, rejected, voided, returned, unaccounted or still pending. */
export function CountTiles({ counts, closed }: { counts: JobCounts; closed: boolean }) {
  const parts: { key: string; value: number; tone: Tone }[] = [
    { key: 'printed_ok', value: counts.printed_ok, tone: 'ok' },
    { key: 'rejected', value: counts.rejected, tone: 'bad' },
    { key: 'voided', value: counts.voided, tone: 'bad' },
    { key: 'unused_returned', value: counts.unused_returned, tone: 'neutral' },
    { key: 'unaccounted', value: counts.unaccounted, tone: 'bad' },
    { key: 'pending', value: counts.pending, tone: 'warn' },
  ];
  const total = Math.max(counts.assigned, 1);
  return (
    <section aria-label="Label counts">
      <div className="meter" role="img" aria-label={`${counts.printed_ok} of ${counts.assigned} printed OK`}>
        {parts.map((p) => (p.value > 0 ? <i key={p.key} className={p.tone} style={{ width: `${(p.value / total) * 100}%` }} /> : null))}
      </div>
      <div className="kpis six">
        <div className="kpi">
          <span className="k">Assigned</span>
          <span className="v">{formatNumber(counts.assigned)}</span>
          <span className="d">labels in this job</span>
        </div>
        <div className="kpi">
          <span className="k">Printed OK</span>
          <span className="v">{formatNumber(counts.printed_ok)}</span>
          <span className="d">work when scanned</span>
        </div>
        <div className="kpi">
          <span className="k">Pending</span>
          <span className="v">{formatNumber(counts.pending)}</span>
          <span className="d">{closed || counts.pending === 0 ? 'none left' : 'not declared yet'}</span>
        </div>
        <div className="kpi">
          <span className="k">Rejected / voided</span>
          <span className="v">{formatNumber(counts.rejected + counts.voided)}</span>
          <span className="d">
            {formatNumber(counts.rejected)} rejected · {formatNumber(counts.voided)} voided
          </span>
        </div>
        <div className="kpi">
          <span className="k">Returned</span>
          <span className="v">{formatNumber(counts.unused_returned)}</span>
          <span className="d">unused, sent back</span>
        </div>
        <div className="kpi">
          <span className="k">Unaccounted</span>
          <span className="v">{formatNumber(counts.unaccounted)}</span>
          <span className="d">{counts.unaccounted ? 'switched off at close' : 'none'}</span>
        </div>
      </div>
    </section>
  );
}

export function DeclarationLog({ declarations }: { declarations: Declaration[] }) {
  const rows = [...declarations].reverse();
  return (
    <section className="panel" aria-labelledby="declaration-log-title">
      <header>
        <h3 id="declaration-log-title">What happened to the labels</h3>
        <span className="muted">Each range is declared once and can't be undone</span>
      </header>
      {rows.length === 0 ? (
        <Empty>Nothing declared yet.</Empty>
      ) : (
        <div className="scroll">
          <table className="cards">
            <thead>
              <tr>
                <th>When</th>
                <th>Outcome</th>
                <th>Serials</th>
                <th>Reason</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((d) => (
                <tr key={d.id}>
                  <td data-label="When">
                    {formatDateTime(d.at)}
                    <div className="small muted">by {d.by}</div>
                  </td>
                  <td data-label="Outcome">
                    <Chip tone={d.outcome === 'printed_ok' ? 'ok' : d.outcome === 'unused_returned' ? 'neutral' : 'bad'}>{OUTCOME_LABELS[d.outcome]}</Chip>
                  </td>
                  <td data-label="Serials" style={{ whiteSpace: 'normal' }}>
                    <span className="mono">
                      <span style={{ whiteSpace: 'nowrap' }}>{d.from_serial} →</span> <span style={{ whiteSpace: 'nowrap' }}>{d.to_serial}</span>
                    </span>
                    <div className="small muted">{plural(d.units, 'label')}</div>
                  </td>
                  <td className="wrap narrow" data-label="Reason">{[d.reason, d.reference].filter(Boolean).join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
