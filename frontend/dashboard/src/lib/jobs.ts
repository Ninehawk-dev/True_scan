import { todayIso } from './format';
import { completeSerial, countRange } from './serials';
import type { PrintJob } from './types';

/** What these checks need, so a job as the brand sees it and a job as Godmode lists it both fit. */
type JobState = Pick<PrintJob, 'status' | 'legacy' | 'vendor_id' | 'counts'> & Partial<Pick<PrintJob, 'downloads' | 'declarations'>>;

/**
 * The brand prints this job itself: no vendor, and it has already taken a print file or declared labels.
 * Before that a new job can still go either way, to a vendor or to the brand's own printer.
 */
export function printsItself(job: JobState): boolean {
  if (job.legacy || job.vendor_id !== null || job.status !== 'draft') return false;
  const declared = job.counts ? job.counts.assigned - job.counts.pending : 0;
  return declared > 0 || (job.downloads?.length ?? 0) > 0 || (job.declarations?.length ?? 0) > 0;
}

/** Nothing is left to do: closed by the vendor, or printed by the brand itself with every label declared. */
export function isFinished(job: JobState): boolean {
  return job.status === 'closed' || (printsItself(job) && job.counts?.pending === 0);
}

/** Still to be done, and its due date has passed. */
export function isOverdue(job: JobState & Pick<PrintJob, 'due_on'>): boolean {
  return Boolean(job.due_on) && !isFinished(job) && String(job.due_on).slice(0, 10) < todayIso();
}

/** The artwork was changed for this one job, and the next jobs don't start like it yet. */
export function artChangeOpen(job: Pick<PrintJob, 'art_changed_at' | 'art_kept_at'>): boolean {
  return Boolean(job.art_changed_at) && (!job.art_kept_at || job.art_kept_at < String(job.art_changed_at));
}

/** What is due first comes first; jobs without a date come last, the newest of them on top. */
export function byDueDate(a: Pick<PrintJob, 'due_on' | 'created_at'>, b: Pick<PrintJob, 'due_on' | 'created_at'>): number {
  if (a.due_on && b.due_on && a.due_on !== b.due_on) return a.due_on < b.due_on ? -1 : 1;
  if (Boolean(a.due_on) !== Boolean(b.due_on)) return a.due_on ? -1 : 1;
  return a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0;
}

/** Whether a job is the one someone is looking for: by its name, product, batch, vendor, or any serial in it. */
export function jobMatches(job: PrintJob, typed: string): boolean {
  const q = typed.trim().toLowerCase();
  if (!q) return true;
  const texts = [job.name, job.config_name, job.product?.name, job.product?.batch_no, job.vendor_name, job.brand_name, job.first_serial, job.last_serial];
  if (texts.some((t) => t?.toLowerCase().includes(q))) return true;
  // Numbers alone match too much; a whole serial finds the job it is in.
  if (!/[a-z]/i.test(q) && q.length < 4) return false;
  const serial = completeSerial(typed, job.first_serial);
  return countRange(job.first_serial, serial) !== null && countRange(serial, job.last_serial) !== null;
}

export type VendorGroup = 'offered' | 'printing' | 'ready' | 'closed';

/** Where a job stands for the vendor: to accept, being printed, only to be closed, or done. */
export function vendorGroup(job: PrintJob): VendorGroup {
  if (job.status === 'offered') return 'offered';
  if (job.status === 'closed') return 'closed';
  return !job.legacy && job.counts !== null && job.counts.pending === 0 ? 'ready' : 'printing';
}

/** Tells the engine which version of a job's artwork a page shows, as the query of a save. */
export function seenArt(art: { art_changed_at?: string | null } | undefined): string {
  return `seen=${encodeURIComponent(art?.art_changed_at ?? 'none')}`;
}
