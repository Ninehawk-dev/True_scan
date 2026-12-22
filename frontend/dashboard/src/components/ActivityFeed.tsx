import { useRef, useState, type FormEvent } from 'react';
import { errorText } from '../lib/api';
import { formatDateTime, formatNumber } from '../lib/format';
import { useLoad } from '../lib/hooks';
import type { BrandActivity as Feed, BrandActivityEvent } from '../lib/types';
import { Empty, ErrorNote, Loading, useToast } from './ui';

export interface FeedQuery {
  limit: number;
  prefix?: string;
  actor?: string;
  before_seq?: number;
}

export type FeedLoader = (query: FeedQuery, signal?: AbortSignal) => Promise<Feed>;

/** What each recorded action means, in words people use. Unknown ones show their code. */
export type ActionLabels = Record<string, string>;

const SHARED: ActionLabels = {
  'auth.login': 'Signed in',
  'auth.login.failed': 'Failed sign-in attempt',
  'auth.login.suspended': 'Sign-in refused: suspended',
  'godmode.view_brand': 'Platform admin opened this dashboard',
  'account.suspend': 'Platform admin suspended an account',
  'account.reactivate': 'Platform admin switched an account back on',
  'account.password.reset': 'Platform admin reset a password',
  'printjob.create': 'Created a print job',
  'printjob.reassign': 'Changed the vendor on a print job',
  'printjob.download': 'Downloaded print files',
  'printjob.accept': 'Accepted a print job',
  'printjob.declare': 'Declared labels',
  'printjob.close': 'Closed a print job',
  'printjob.placement': 'Changed artwork placement',
  'printjob.artwork_replaced': 'Replaced artwork',
};

export const BRAND_ACTIONS: ActionLabels = {
  ...SHARED,
  'team.add': 'Added a team member',
  'team.update': 'Changed a team member',
  'team.remove': 'Removed a team member',
  'team.suspend': 'Suspended a team member',
  'team.reactivate': 'Let a team member sign in again',
  'engagement.create': 'Started working with a printing vendor',
  'engagement.revoke': 'Stopped working with a printing vendor',
  'printjob.accept': 'Vendor accepted a print job',
  'printjob.declare': 'Vendor declared printed labels',
  'printjob.close': 'Print job closed',
  'brand.admin.add': 'Platform admin added a brand admin',
  'label.flag': 'Scan history flagged a label',
  'label.block': 'Blocked a label',
  'label.unblock': 'Unblocked a label',
  'label.clear_flag': 'Cleared a label’s flag',
};

export const VENDOR_ACTIONS: ActionLabels = {
  ...SHARED,
  'vendor.team.add': 'Added a team member',
  'vendor.team.remove': 'Removed a team member',
  'vendor.team.suspend': 'Suspended a team member',
  'vendor.team.reactivate': 'Let a team member sign in again',
  'vendor.team.password_reset': 'Reset a team member’s password',
  'vendor.admin.add': 'Platform admin added a vendor admin',
  'engagement.create': 'A brand started working with you',
  'engagement.revoke': 'A brand stopped working with you',
  'press.register': 'Registered a press',
  'press.approved': 'Platform admin approved a press',
  'press.rejected': 'Platform admin did not approve a press',
  'press.resubmit': 'Sent a press for approval again',
};

function detail(e: BrandActivityEvent): string | null {
  const parts = [
    e.before !== undefined && e.before !== null ? `before: ${JSON.stringify(e.before)}` : null,
    e.after !== undefined && e.after !== null ? `after: ${JSON.stringify(e.after)}` : null,
  ];
  return parts.filter(Boolean).join('\n') || null;
}

const PAGE = 50;

/**
 * A readable, filterable, pageable list of what happened in one organisation. The caller says where to
 * fetch from and what the actions are called; `scope` changes when the data should be fetched again.
 */
export default function ActivityFeed({
  load,
  scope,
  kinds,
  actions,
  heading = 'Recent activity',
}: {
  load: FeedLoader;
  scope?: unknown;
  kinds: [string, string][];
  actions: ActionLabels;
  heading?: string;
}) {
  const toast = useToast();
  const loader = useRef(load);
  loader.current = load;
  const [draft, setDraft] = useState({ prefix: '', actor: '' });
  const [applied, setApplied] = useState({ prefix: '', actor: '' });
  const [older, setOlder] = useState<BrandActivityEvent[]>([]);
  const [more, setMore] = useState<{ next: number | null; busy: boolean }>({ next: null, busy: false });
  const [open, setOpen] = useState<number | null>(null);

  const query = (before?: number): FeedQuery => ({ limit: PAGE, prefix: applied.prefix || undefined, actor: applied.actor.trim() || undefined, before_seq: before });
  const log = useLoad(
    async (signal) => {
      setOlder([]);
      const page = await loader.current(query(), signal);
      setMore({ next: page.next_before, busy: false });
      return page;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scope, applied],
  );

  async function loadOlder() {
    if (more.next === null) return;
    setMore({ ...more, busy: true });
    try {
      const page = await loader.current(query(more.next));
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
    <section className="panel scroll" aria-labelledby="act-title">
      <header>
        <h3 id="act-title">{heading}</h3>
      </header>
      <form className="filters" onSubmit={apply} aria-label="Filter activity">
        <select aria-label="Kind of activity" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })}>
          {kinds.map(([value, label]) => (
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
                    {actions[e.action] ?? e.action}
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
  );
}
