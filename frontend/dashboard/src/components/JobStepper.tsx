import type { CSSProperties, ReactNode } from 'react';
import { formatNumber, plural } from '../lib/format';
import { printsItself } from '../lib/jobs';
import { openRanges, rangesInWords } from '../lib/serials';
import type { PrintJob } from '../lib/types';

const STEPS = ['Assign a vendor', 'Vendor accepts', 'Printing', 'Closed'];

export interface JobStep {
  label: string;
  state: 'done' | 'current' | 'todo';
}

/** Which of the four steps a job is on (0-based). A closed job is past the last step. */
export function stepOf(status: PrintJob['status']): number {
  switch (status) {
    case 'draft':
      return 0;
    case 'offered':
      return 1;
    case 'accepted':
    case 'in_progress':
      return 2;
    default:
      return 4;
  }
}

/** One plain sentence: what happens next and who has to do it. */
export function waitingOn(job: Pick<PrintJob, 'status' | 'vendor_name' | 'press_name' | 'counts' | 'legacy'>, perspective: 'brand' | 'vendor'): string {
  const vendor = job.vendor_name ?? 'the vendor';
  const mine = perspective === 'vendor';
  const printed = job.counts && !job.legacy ? ` ${formatNumber(job.counts.printed_ok)} of ${formatNumber(job.counts.assigned)} labels are printed.` : '';
  switch (job.status) {
    case 'draft':
      return mine ? 'This job has not been offered to you yet.' : 'Waiting on you: choose a printing vendor, or print these labels yourself.';
    case 'offered':
      return mine ? 'Waiting on you: accept this job with one of your approved presses.' : `Waiting on ${vendor}: they need to accept the job with one of their approved presses.`;
    case 'accepted':
      return mine
        ? 'Waiting on you: download the print files and print them.'
        : `${vendor} accepted${job.press_name ? ` on ${job.press_name}` : ''}. Waiting on them to download the print files and print.`;
    case 'in_progress':
      if (!mine) return `${vendor} is printing and declaring.${printed} When every label is accounted for they close the job.`;
      return job.counts?.pending === 0 ? 'Waiting on you: every label is declared, so close the job.' : `Waiting on you: declare what came out of the printer.${printed}`;
    default:
      return 'This job is closed. Every label is accounted for.';
  }
}

/** A brand that prints its own labels has a shorter road: no vendor to choose and nobody who closes the job. */
export function ownPrint(job: PrintJob): { steps: JobStep[]; next: string } | null {
  if (!printsItself(job)) return null;
  const pending = job.counts?.pending ?? 0;
  const printed = job.counts?.printed_ok ?? 0;
  return {
    steps: [
      { label: 'Download and print', state: 'done' },
      { label: 'Declare what was printed', state: pending > 0 ? 'current' : 'done' },
      { label: 'All declared', state: pending > 0 ? 'todo' : 'done' },
    ],
    next:
      pending > 0
        ? `You are printing these yourself. Declare what came out of the printer: a label works only after that. ${plural(pending, 'label')} still to declare.`
        : `Every label is declared. ${plural(printed, 'label')} printed OK, and ${printed === 1 ? 'it works' : 'they work'} when a shopper scans.`,
  };
}

/** The life of a print job in a few steps, with the current one marked and what happens next under them. */
export default function JobStepper({
  job,
  perspective,
  steps,
  next,
  action,
}: {
  job: PrintJob;
  perspective: 'brand' | 'vendor';
  /** Other steps than the usual four, for whoever follows a different road. */
  steps?: JobStep[];
  /** Another sentence under them, such as who this is waiting for. */
  next?: string;
  /** The button for the step the job is on, when it is this person's turn. */
  action?: ReactNode;
}) {
  const at = stepOf(job.status);
  const attention = job.status === 'closed' && job.needs_attention;
  const lost = job.reconciliation?.unaccounted ?? job.counts?.unaccounted ?? 0;
  const left = attention ? (openRanges(job) ?? []) : [];
  const rows = steps ?? STEPS.map((label, i): JobStep => ({ label, state: i < at ? 'done' : i === at ? 'current' : 'todo' }));
  return (
    <section className="stepper" aria-label="Where this job is">
      <ol style={{ '--steps': rows.length } as CSSProperties}>
        {rows.map(({ label, state }, i) => (
          <li key={label} className={state} aria-current={state === 'current' ? 'step' : undefined}>
            <span className="dot" aria-hidden="true">
              {state === 'done' ? '✓' : i + 1}
            </span>
            <span className="label">{label}</span>
            <span className="sr-only">{state === 'done' ? ' (done)' : state === 'current' ? ' (now)' : ' (later)'}</span>
          </li>
        ))}
      </ol>
      <div className={attention ? 'next bad' : 'next'}>
        <p>{attention
          ? `Closed. ${plural(lost, 'label was', 'labels were')} never declared and ${lost === 1 ? 'is' : 'are'} switched off${left.length > 0 ? `: ${rangesInWords(left)}` : ''}.`
          : (next ?? waitingOn(job, perspective))}</p>
        {action}
      </div>
    </section>
  );
}
