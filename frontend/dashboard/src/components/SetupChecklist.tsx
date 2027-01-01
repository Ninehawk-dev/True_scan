import { Check } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useBrandApi, useLoad } from '../lib/hooks';
import { isFinished, printsItself } from '../lib/jobs';
import { useSession } from '../lib/session';
import type { Engagement, PrintJob, TeamMember } from '../lib/types';

interface Step {
  key: string;
  title: string;
  done: boolean;
  to: string;
  action: string;
}

/**
 * A short "get started" list for brand admins. It shows what is left and links straight to it, and
 * disappears once everything is done. If anything can't be loaded it stays hidden rather than guess.
 */
export default function SetupChecklist() {
  const api = useBrandApi();
  const { account } = useSession();
  const products = useLoad((s) => api.get<unknown[]>('/api/brand/products', undefined, s), [api]);
  const vendors = useLoad((s) => api.get<Engagement[]>('/api/brand/vendors', undefined, s), [api]);
  const jobs = useLoad((s) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, s), [api]);
  const artwork = useLoad((s) => api.get<unknown[]>('/api/brand/artwork', undefined, s), [api]);
  const team = useLoad((s) => api.get<TeamMember[]>('/api/brand/team', undefined, s), [api]);

  if (!products.data || !vendors.data || !jobs.data || !team.data) return null;

  const realJobs = jobs.data.filter((j) => !j.legacy);
  // The job to go on with: the newest that isn't finished.
  const going = realJobs.find((j) => !isFinished(j));
  const steps: Step[] = [
    { key: 'art', title: 'Have your label ready as a print-ready PDF, and upload it', done: realJobs.length > 0 || (artwork.data ?? []).length > 0, to: '/brand/bulk?upload=1', action: 'Upload the PDF' },
    {
      key: 'vendor',
      title: 'Choose a printing vendor, or print the labels yourself',
      done: vendors.data.some((v) => v.status === 'active') || realJobs.some(printsItself),
      to: '/brand/vendors',
      action: 'Choose a vendor',
    },
    { key: 'job', title: 'Create your first print job', done: realJobs.length > 0 || products.data.length > 0, to: '/brand/bulk/new', action: 'Create a print job' },
    {
      key: 'closed',
      title: 'Get every label of a job declared, so shoppers can scan them',
      done: realJobs.some(isFinished),
      to: going ? `/brand/bulk/jobs/${going.id}` : '/brand/bulk',
      action: going ? 'Open the job' : 'Open print jobs',
    },
  ];
  // Only worth asking when the server expects admins to use an authenticator.
  if (account?.mfa_required) {
    const missing = team.data.filter((m) => m.role === 'brand_admin' && m.status !== 'suspended' && m.mfa_enrolled === false);
    steps.push({
      key: 'mfa',
      title: missing.length ? `${missing.length === 1 ? '1 admin has' : `${missing.length} admins have`} not set up an authenticator` : 'Every admin has an authenticator',
      done: missing.length === 0,
      to: '/brand/team',
      action: 'Open team',
    });
  }
  if (steps.every((s) => s.done)) return null;

  const left = steps.filter((s) => !s.done).length;
  return (
    <section className="panel setup" style={{ marginBottom: 14 }} aria-labelledby="setup-title">
      <header>
        <h3 id="setup-title">Getting started</h3>
        <span className="small muted">{left === 1 ? '1 step left' : `${left} steps left`}</span>
      </header>
      <ol className="setup-list">
        {steps.map((s) => (
          <li key={s.key} className={s.done ? 'done' : undefined}>
            <span className="box" aria-hidden="true">
              {s.done ? <Check size={13} /> : null}
            </span>
            <span>
              {s.title}
              <span className="sr-only">{s.done ? ' (done)' : ' (to do)'}</span>
            </span>
            {s.done ? null : (
              <Link className="btn small" to={s.to}>
                {s.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
