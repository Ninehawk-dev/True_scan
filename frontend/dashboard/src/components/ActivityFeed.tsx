import { Fragment, useRef, useState, type FormEvent } from 'react';
import { activityDetails, activityText, type Reader } from '../lib/activityWords';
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

const PAGE = 50;

/**
 * A readable, filterable, pageable list of what happened in one organisation. The caller says where to
 * fetch from and who reads it; `scope` changes when the data should be fetched again.
 */
export default function ActivityFeed({
  load,
  scope,
  kinds,
  reader,
  heading = 'Recent activity',
}: {
  load: FeedLoader;
  scope?: unknown;
  kinds: [string, string][];
  reader: Reader;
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
        <input className="grow" type="search" aria-label="Who did it" placeholder="Who (name or username)" value={draft.actor} onChange={(e) => setDraft({ ...draft, actor: e.target.value })} />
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
              const extra = activityDetails(e);
              const shown = open === e.seq;
              return (
                <tr key={e.seq}>
                  <td>{formatDateTime(e.at)}</td>
                  <td>
                    {e.actor_name ?? e.actor ?? 'TrueScan'}
                    {e.actor_name && e.actor ? <div className="small muted">{e.actor}</div> : null}
                  </td>
                  <td className="wrap">
                    {activityText(e, reader)}{' '}
                    {extra.length > 0 ? (
                      <button type="button" className="link-btn small" aria-expanded={shown} onClick={() => setOpen(shown ? null : e.seq)}>
                        {shown ? 'Hide details' : 'Details'}
                      </button>
                    ) : null}
                    {shown ? (
                      <dl className="kv small" style={{ marginTop: 6 }}>
                        {extra.map((line) => (
                          <Fragment key={line.label}>
                            <dt>{line.label}</dt>
                            <dd>{line.value}</dd>
                          </Fragment>
                        ))}
                      </dl>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      <div className="pager">
        <span>{events.length > 0 ? `Showing ${formatNumber(events.length)} event${events.length === 1 ? '' : 's'}` : ''}</span>
        {more.next !== null ? (
          <button type="button" className="btn small" onClick={() => void loadOlder()} disabled={more.busy}>
            {more.busy ? 'Loading…' : 'Show older'}
          </button>
        ) : null}
      </div>
    </section>
  );
}
