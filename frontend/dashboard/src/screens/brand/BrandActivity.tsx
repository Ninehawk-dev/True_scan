import { useState, type FormEvent } from 'react';
import { Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { BrandActivity as Feed, BrandActivityEvent } from '../../lib/types';

/** What each recorded action means, in words a brand admin would use. Unknown ones show their code. */
const ACTIONS: Record<string, string> = {
  'team.add': 'Added a team member',
  'team.update': 'Changed a team member',
  'team.remove': 'Removed a team member',
  'team.suspend': 'Suspended a team member',
  'team.reactivate': 'Let a team member sign in again',
  'engagement.create': 'Started working with a printing vendor',
  'engagement.revoke': 'Stopped working with a printing vendor',
  'printjob.create': 'Created a print job',
  'printjob.reassign': 'Changed the vendor on a print job',
  'printjob.download': 'Downloaded print files',
  'printjob.accept': 'Vendor accepted a print job',
  'printjob.declare': 'Vendor declared printed labels',
  'printjob.close': 'Print job closed',
  'printjob.placement': 'Changed artwork placement',
  'printjob.artwork_replaced': 'Replaced artwork',
  'auth.login': 'Signed in',
  'auth.login.failed': 'Failed sign-in attempt',
  'auth.login.suspended': 'Sign-in refused: suspended',
  'brand.admin.add': 'Platform admin added a brand admin',
  'godmode.view_brand': 'Platform admin opened this dashboard',
  'account.suspend': 'Platform admin suspended an account',
  'account.reactivate': 'Platform admin switched an account back on',
  'account.password.reset': 'Platform admin reset a password',
};

const KINDS: [string, string][] = [
  ['', 'All activity'],
  ['team.', 'Team changes'],
  ['engagement.', 'Printing vendors'],
  ['printjob.', 'Print jobs'],
  ['auth.', 'Sign-ins'],
];

const describe = (e: BrandActivityEvent) => ACTIONS[e.action] ?? e.action;

function detail(e: BrandActivityEvent): string | null {
  const parts = [
    e.before !== undefined && e.before !== null ? `before: ${JSON.stringify(e.before)}` : null,
    e.after !== undefined && e.after !== null ? `after: ${JSON.stringify(e.after)}` : null,
  ];
  return parts.filter(Boolean).join('\n') || null;
}

const PAGE = 50;

export default function BrandActivity() {
  const api = useBrandApi();
  const toast = useToast();
  const [draft, setDraft] = useState({ prefix: '', actor: '' });
  const [applied, setApplied] = useState({ prefix: '', actor: '' });
  const [older, setOlder] = useState<BrandActivityEvent[]>([]);
  const [more, setMore] = useState<{ next: number | null; busy: boolean }>({ next: null, busy: false });
  const [open, setOpen] = useState<number | null>(null);

  const query = (before?: number) => ({ limit: PAGE, prefix: applied.prefix || undefined, actor: applied.actor.trim() || undefined, before_seq: before });
  const log = useLoad(
    async (signal) => {
      setOlder([]);
      const page = await api.get<Feed>('/api/brand/activity', query(), signal);
      setMore({ next: page.next_before, busy: false });
      return page;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [api, applied],
  );

  async function loadOlder() {
    if (more.next === null) return;
    setMore({ ...more, busy: true });
    try {
      const page = await api.get<Feed>('/api/brand/activity', query(more.next));
      setOlder((rows) => [...rows, ...page.events]);
      setMore({ next: page.next_before, busy: false });
    } catch (err) {
      toast(errorText(err));
      setMore({ ...more, busy: false });
    }
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    setApplied(draft);
  }

  const events = [...(log.data?.events ?? []), ...older];
  const filtered = Boolean(applied.prefix || applied.actor);

  return (
    <>
      <PageHead title="Activity" description="Who did what in your brand: team changes, vendors, print jobs and sign-ins. Newest first." />
      <section className="panel scroll" aria-labelledby="act-title">
        <header>
          <h3 id="act-title">Recent activity</h3>
        </header>
        <form className="filters" onSubmit={apply} aria-label="Filter activity">
          <select aria-label="Kind of activity" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })}>
            {KINDS.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <input className="grow" type="search" aria-label="Who did it" placeholder="Who (username)" value={draft.actor} onChange={(e) => setDraft({ ...draft, actor: e.target.value })} />
          <button type="submit" className="btn small primary">
            Apply
          </button>
          {filtered ? (
            <button
              type="button"
              className="btn small"
              onClick={() => {
                setDraft({ prefix: '', actor: '' });
                setApplied({ prefix: '', actor: '' });
              }}
            >
              Clear
            </button>
          ) : null}
        </form>
        {log.error ? <ErrorNote message={log.error} onRetry={log.reload} /> : null}
        {log.loading && !log.data ? <Loading /> : null}
        {log.data && events.length === 0 ? <Empty>{filtered ? 'Nothing matches those filters.' : 'Nothing has happened here yet.'}</Empty> : null}
        {events.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
              </tr>
            </thead>
            <tbody>
              {events.map((e) => {
                const extra = detail(e);
                return (
                  <tr key={e.seq} className={extra ? 'link' : undefined} onClick={extra ? () => setOpen(open === e.seq ? null : e.seq) : undefined}>
                    <td>{formatDateTime(e.at)}</td>
                    <td className="mono">{e.actor ?? '—'}</td>
                    <td>
                      {describe(e)}
                      {e.target ? <span className="small muted mono"> · {e.target}</span> : null}
                      {open === e.seq && extra ? <pre className="event-detail">{extra}</pre> : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
        <div className="pager">
          <span>{events.length > 0 ? `Showing ${formatNumber(events.length)} event${events.length === 1 ? '' : 's'}. Select a row to see what changed.` : ''}</span>
          {more.next !== null ? (
            <button type="button" className="btn small" onClick={() => void loadOlder()} disabled={more.busy}>
              {more.busy ? 'Loading…' : 'Show older'}
            </button>
          ) : null}
        </div>
      </section>
    </>
  );
}
