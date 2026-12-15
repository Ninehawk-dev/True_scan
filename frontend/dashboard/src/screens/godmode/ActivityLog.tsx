import { Download } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Chip, Empty, ErrorNote, Loading, useToast } from '../../components/ui';
import { download, errorText, request } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { AuditEvent, AuditLog } from '../../lib/types';

export const ACTION_GROUPS: [string, string][] = [
  ['', 'All activity'],
  ['auth.', 'Sign-ins'],
  ['account.', 'Account changes'],
  ['team.', 'Team changes'],
  ['brand.', 'Brands'],
  ['vendor.', 'Vendors'],
  ['engagement.', 'Vendor engagements'],
  ['press.', 'Presses'],
  ['printjob.', 'Print jobs'],
  ['godmode.', 'Godmode visits'],
  ['audit.', 'Log exports'],
];

interface Filters {
  prefix: string;
  actor: string;
  since: string;
  until: string;
}

const NONE: Filters = { prefix: '', actor: '', since: '', until: '' };

/** A date typed as YYYY-MM-DD becomes the start or end of that day, in the log's own (UTC) clock. */
function bound(day: string, end: boolean): string | undefined {
  return day ? `${day}T${end ? '23:59:59.999999' : '00:00:00'}` : undefined;
}

function detail(e: AuditEvent): string | null {
  const parts = [e.before !== undefined && e.before !== null ? `before: ${JSON.stringify(e.before)}` : null, e.after !== undefined && e.after !== null ? `after: ${JSON.stringify(e.after)}` : null];
  const text = parts.filter(Boolean).join('\n');
  return text || null;
}

/**
 * The activity log with filters, older pages and a CSV export. `brandId` / `vendorId` narrow it to one
 * organisation (what its team did, and what was done to it).
 */
export default function ActivityLog({ brandId, vendorId, pageSize = 50 }: { brandId?: number; vendorId?: number; pageSize?: number }) {
  const toast = useToast();
  const [draft, setDraft] = useState<Filters>(NONE);
  const [applied, setApplied] = useState<Filters>(NONE);
  const [older, setOlder] = useState<AuditEvent[]>([]);
  const [more, setMore] = useState<{ next: number | null; busy: boolean }>({ next: null, busy: false });
  const [exporting, setExporting] = useState(false);
  const [open, setOpen] = useState<number | null>(null);

  const filterQuery = () => ({
    prefix: applied.prefix,
    actor: applied.actor.trim(),
    since: bound(applied.since, false),
    until: bound(applied.until, true),
    brand_id: brandId,
    vendor_id: vendorId,
  });
  const query = (before?: number) => ({ ...filterQuery(), limit: pageSize, before_seq: before });

  const log = useLoad(
    async (signal) => {
      setOlder([]);
      const page = await request<AuditLog>('GET', '/api/godmode/audit', { signal, query: query() });
      setMore({ next: page.next_before ?? null, busy: false });
      return page;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applied, brandId, vendorId],
  );

  async function loadOlder() {
    if (more.next === null) return;
    setMore({ ...more, busy: true });
    try {
      const page = await request<AuditLog>('GET', '/api/godmode/audit', { query: query(more.next) });
      setOlder((rows) => [...rows, ...page.events]);
      setMore({ next: page.next_before ?? null, busy: false });
    } catch (err) {
      toast(errorText(err));
      setMore({ ...more, busy: false });
    }
  }

  async function exportCsv() {
    setExporting(true);
    try {
      await download('/api/godmode/audit/export.csv', filterQuery(), 'truescan-activity-log.csv');
      toast('Downloaded the activity log');
    } catch (err) {
      toast(errorText(err));
    } finally {
      setExporting(false);
    }
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    setApplied(draft);
  }

  const events = [...(log.data?.events ?? []), ...older];
  const chain = log.data?.chain;
  const filtered = applied.prefix || applied.actor || applied.since || applied.until;

  return (
    <section className="panel scroll" aria-labelledby="audit-title">
      <header>
        <h3 id="audit-title">Activity log</h3>
        <div className="actions">
          {chain ? (
            <Chip tone={chain.ok ? 'ok' : 'bad'}>{chain.ok ? `Log intact · ${formatNumber(chain.checked)} events checked` : `Log altered at event ${chain.broken_at}`}</Chip>
          ) : null}
          <button type="button" className="btn small" onClick={() => void exportCsv()} disabled={exporting}>
            <Download size={14} /> {exporting ? 'Preparing…' : 'Download CSV'}
          </button>
        </div>
      </header>
      <form className="filters" onSubmit={apply} aria-label="Filter the activity log">
        <select aria-label="Kind of activity" value={draft.prefix} onChange={(e) => setDraft({ ...draft, prefix: e.target.value })}>
          {ACTION_GROUPS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <input className="grow" type="search" aria-label="Who did it" placeholder="Who (username)" value={draft.actor} onChange={(e) => setDraft({ ...draft, actor: e.target.value })} />
        <input type="date" aria-label="From date" value={draft.since} onChange={(e) => setDraft({ ...draft, since: e.target.value })} />
        <input type="date" aria-label="To date" value={draft.until} onChange={(e) => setDraft({ ...draft, until: e.target.value })} />
        <button type="submit" className="btn small primary">
          Apply
        </button>
        {filtered ? (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              setDraft(NONE);
              setApplied(NONE);
            }}
          >
            Clear
          </button>
        ) : null}
      </form>
      {log.error ? <ErrorNote message={log.error} onRetry={log.reload} /> : null}
      {log.loading && !log.data ? <Loading /> : null}
      {log.data && events.length === 0 ? <Empty>{filtered ? 'Nothing matches those filters.' : 'Nothing recorded yet.'}</Empty> : null}
      {events.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>When</th>
              <th>Who</th>
              <th>What</th>
              <th>Target</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => {
              const extra = detail(e);
              return (
                <tr key={e.seq} className={extra ? 'link' : undefined} onClick={extra ? () => setOpen(open === e.seq ? null : e.seq) : undefined}>
                  <td className="num">{e.seq}</td>
                  <td>{formatDateTime(e.at)}</td>
                  <td className="mono">{e.actor?.username ?? '—'}</td>
                  <td className="mono">
                    {e.action}
                    {open === e.seq && extra ? <pre className="event-detail">{extra}</pre> : null}
                  </td>
                  <td className="mono">{e.target ?? '—'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      <div className="pager">
        <span>
          {events.length > 0 ? `Showing ${formatNumber(events.length)} event${events.length === 1 ? '' : 's'}, newest first. Select a row to see what changed.` : ''}
        </span>
        {more.next !== null ? (
          <button type="button" className="btn small" onClick={() => void loadOlder()} disabled={more.busy}>
            {more.busy ? 'Loading…' : 'Show older'}
          </button>
        ) : null}
      </div>
      <p className="small muted" style={{ marginTop: 10 }}>
        Every entry is locked to the one before it, so any edit or deletion shows up here as an altered log.
      </p>
    </section>
  );
}
