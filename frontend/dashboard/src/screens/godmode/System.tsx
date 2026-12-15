import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Chip, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDateTime, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { SecuritySummary, SystemInfo } from '../../lib/types';

function SignInTrouble({ title, group, empty }: { title: string; group: SecuritySummary['failed']; empty: string }) {
  return (
    <div>
      <h4 style={{ margin: '0 0 6px', fontSize: '0.85rem' }}>
        {title} <Chip tone={group.count ? 'warn' : 'ok'}>{formatNumber(group.count)}</Chip>
      </h4>
      {group.recent.length === 0 ? (
        <p className="small muted">{empty}</p>
      ) : (
        <ul className="small" style={{ margin: 0, paddingLeft: 18 }}>
          {group.recent.map((e) => (
            <li key={e.seq}>
              <span className="mono">{e.who ?? 'unknown'}</span> · {formatDateTime(e.at)}
              {e.ip ? <span className="muted"> · {e.ip}</span> : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Is the platform healthy and set up safely? In plain words, with what to do about each gap. */
export default function System() {
  const system = useLoad((signal) => request<SystemInfo>('GET', '/api/godmode/system', { signal }), []);
  const security = useLoad((signal) => request<SecuritySummary>('GET', '/api/godmode/security', { signal }), []);
  const data = system.data;
  const gaps = data ? data.checks.filter((c) => !c.ok).length : 0;

  return (
    <>
      <PageHead title="System & security" description="Whether the platform is running and set up safely. This page only reads; it never shows a password or key." />
      {system.error ? <ErrorNote message={system.error} onRetry={system.reload} /> : null}
      {system.loading && !data ? <Loading /> : null}
      {data ? (
        <div className="stack">
          <div className="kpis four" style={{ marginBottom: 0 }}>
            <div className="kpi">
              <span className="k">Database</span>
              <span className="v" style={{ fontSize: '1.2rem' }}>
                {data.db.ok ? 'Connected' : 'Not connected'}
              </span>
              <span className="d">{data.db.ok ? 'MongoDB' : (data.db.error ?? 'Running on local storage')}</span>
            </div>
            <div className="kpi">
              <span className="k">Background tasks</span>
              <span className="v">{formatNumber((data.queue.queued ?? 0) + (data.queue.running ?? 0))}</span>
              <span className="d">
                waiting or running · {formatNumber(data.queue.dead ?? 0)} failed for good
              </span>
            </div>
            <div className="kpi">
              <span className="k">Activity log</span>
              <span className="v">{formatNumber(data.audit.last_seq)}</span>
              <span className="d">
                events{data.audit.anchor_age_minutes !== null ? ` · sealed ${data.audit.anchor_age_minutes} min ago` : ' · not sealed yet'}
              </span>
            </div>
            <div className="kpi">
              <span className="k">Engine</span>
              <span className="v" style={{ fontSize: '1.2rem' }}>
                {data.engine_version}
              </span>
              <span className="d">code and pattern version</span>
            </div>
          </div>

          <section className="panel" aria-labelledby="checks-title">
            <header>
              <h3 id="checks-title">Setup checklist</h3>
              <span className="muted">{gaps === 0 ? 'Everything is set up' : `${gaps} thing${gaps === 1 ? '' : 's'} to fix`}</span>
            </header>
            <ul className="checks">
              {data.checks.map((c) => (
                <li key={c.key} className={c.ok ? 'ok' : 'bad'}>
                  <span className="mark" aria-hidden="true">
                    {c.ok ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
                  </span>
                  <div>
                    <b>
                      {c.label} <span className="sr-only">{c.ok ? 'is fine' : 'needs attention'}</span>
                    </b>
                    <span className="small">{c.detail}</span>
                    {c.fix ? <p className="small fix">To fix: {c.fix}</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}

      <section className="panel" aria-labelledby="signin-title" style={{ marginTop: 16 }}>
        <header>
          <h3 id="signin-title">Sign-in trouble, last 7 days</h3>
          <Link className="text-link" to="/godmode/activity">
            Open the activity log
          </Link>
        </header>
        {security.error ? <ErrorNote message={security.error} onRetry={security.reload} /> : null}
        {security.loading && !security.data ? <Loading /> : null}
        {security.data ? (
          <div className="grid cols-3">
            <SignInTrouble title="Wrong password" group={security.data.failed} empty="No failed sign-ins." />
            <SignInTrouble title="Blocked (too many tries)" group={security.data.blocked} empty="Nobody was blocked." />
            <SignInTrouble title="Suspended accounts that tried" group={security.data.suspended} empty="No suspended account tried to sign in." />
          </div>
        ) : null}
      </section>
    </>
  );
}
