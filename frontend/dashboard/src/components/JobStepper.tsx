import { formatNumber } from '../lib/format';
import type { PrintJob } from '../lib/types';

const STEPS = ['Assign a vendor', 'Vendor accepts', 'Printing', 'Closed'];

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
      return mine ? 'This job has not been offered to you yet.' : 'Waiting on you: choose a printing vendor below. They see the job once it is assigned.';
    case 'offered':
      return mine ? 'Waiting on you: accept this job with one of your approved presses.' : `Waiting on ${vendor}: they need to accept the job with one of their approved presses.`;
    case 'accepted':
      return mine
        ? `Waiting on you: download the print files, print, then declare what you printed.`
        : `${vendor} accepted${job.press_name ? ` on ${job.press_name}` : ''}. Waiting on them to download the print files and print.`;
    case 'in_progress':
      return mine ? `Waiting on you: declare every label, then close the job.${printed}` : `${vendor} is printing and declaring.${printed} When every label is accounted for they close the job.`;
    default:
      return 'This job is closed. Every label is accounted for.';
  }
}

/** The life of a print job in four steps, with the current one marked. */
export default function JobStepper({ job, perspective }: { job: PrintJob; perspective: 'brand' | 'vendor' }) {
  const at = stepOf(job.status);
  const attention = job.status === 'closed' && job.needs_attention;
  return (
    <section className="stepper" aria-label="Where this job is">
      <ol>
        {STEPS.map((label, i) => {
          const state = i < at ? 'done' : i === at ? 'current' : 'todo';
          return (
            <li key={label} className={state} aria-current={state === 'current' ? 'step' : undefined}>
              <span className="dot" aria-hidden="true">
                {state === 'done' ? '✓' : i + 1}
              </span>
              <span className="label">{label}</span>
              <span className="sr-only">{state === 'done' ? ' (done)' : state === 'current' ? ' (now)' : ' (later)'}</span>
            </li>
          );
        })}
      </ol>
      <p className={attention ? 'next bad' : 'next'}>
        {attention ? 'Closed, but some labels were never accounted for. See the notice below.' : waitingOn(job, perspective)}
      </p>
    </section>
  );
}
