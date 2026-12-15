import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber, temporaryPassword } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import type { AuditLog, Press, Vendor } from '../../lib/types';
import { PRESS_STATUS, TECHNOLOGY_LABELS } from '../vendor/Presses';

export function PressQueue() {
  const toast = useToast();
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/godmode/presses', { signal }), []);
  const [working, setWorking] = useState<number | null>(null);

  async function decide(p: Press, decision: 'approved' | 'rejected') {
    const note = decision === 'rejected' ? window.prompt(`Why isn't ${p.name} approved? The vendor will see this.`, '') : null;
    if (decision === 'rejected' && note === null) return;
    setWorking(p.id);
    try {
      await request('POST', `/api/godmode/presses/${p.id}/decision`, { body: { decision, note: note?.trim() || null } });
      toast(`${p.name} ${decision === 'approved' ? 'approved' : 'not approved'}`);
      presses.reload();
    } catch (err) {
      toast(errorText(err));
    } finally {
      setWorking(null);
    }
  }

  // Waiting ones first: those are the ones that need a decision.
  const rows = [...(presses.data ?? [])].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
  return (
    <section className="panel scroll" aria-labelledby="press-queue-title">
      <header>
        <h3 id="press-queue-title">Presses</h3>
        <span className="muted">A vendor can only accept jobs on an approved press</span>
      </header>
      {presses.error ? <ErrorNote message={presses.error} onRetry={presses.reload} /> : null}
      {presses.loading && !presses.data ? <Loading /> : null}
      {presses.data && rows.length === 0 ? <Empty>No presses registered yet.</Empty> : null}
      {rows.length > 0 ? (
        <table>
          <thead>
            <tr>
              <th>Press</th>
              <th>Vendor</th>
              <th>Technology</th>
              <th>Status</th>
              <th>Added</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td>
                  <b>{p.name}</b>
                  <div className="small muted">{[p.dpi ? `${p.dpi} dpi` : null, p.substrate].filter(Boolean).join(' · ')}</div>
                  {p.notes ? <div className="small muted">{p.notes}</div> : null}
                </td>
                <td>{p.vendor_name ?? '—'}</td>
                <td>{TECHNOLOGY_LABELS[p.technology] ?? p.technology}</td>
                <td>
                  <Chip tone={PRESS_STATUS[p.status]?.tone ?? 'neutral'}>{PRESS_STATUS[p.status]?.label ?? p.status}</Chip>
                </td>
                <td>{formatDate(p.created_at)}</td>
                <td>
                  <div className="actions">
                    {p.status !== 'approved' ? (
                      <button type="button" className="btn small primary" disabled={working !== null} onClick={() => void decide(p, 'approved')}>
                        Approve
                      </button>
                    ) : null}
                    {p.status !== 'rejected' ? (
                      <button type="button" className="btn small" disabled={working !== null} onClick={() => void decide(p, 'rejected')}>
                        Don't approve
                      </button>
                    ) : null}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

export function AuditPanel() {
  const log = useLoad((signal) => request<AuditLog>('GET', '/api/godmode/audit', { signal, query: { limit: 50 } }), []);
  const events = log.data?.events ?? [];
  return (
    <section className="panel scroll" aria-labelledby="audit-title">
      <header>
        <h3 id="audit-title">Activity log</h3>
        {log.data ? (
          <Chip tone={log.data.chain.ok ? 'ok' : 'bad'}>
            {log.data.chain.ok ? `Log intact · ${formatNumber(log.data.chain.checked)} events checked` : `Log altered at event ${log.data.chain.broken_at}`}
          </Chip>
        ) : null}
      </header>
      {log.error ? <ErrorNote message={log.error} onRetry={log.reload} /> : null}
      {log.loading && !log.data ? <Loading /> : null}
      {log.data && events.length === 0 ? <Empty>Nothing recorded yet.</Empty> : null}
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
            {events.map((e) => (
              <tr key={e.seq}>
                <td className="num">{e.seq}</td>
                <td>{formatDateTime(e.at)}</td>
                <td className="mono">{e.actor?.username ?? '—'}</td>
                <td className="mono">{e.action}</td>
                <td className="mono">{e.target ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      <p className="small muted" style={{ marginTop: 10 }}>
        Every entry is locked to the one before it, so any edit or deletion shows up here as an altered log.
      </p>
    </section>
  );
}

export default function Vendors() {
  const vendors = useLoad((signal) => request<Vendor[]>('GET', '/api/godmode/vendors', { signal }), []);
  const [form, setForm] = useState({ name: '', admin_username: '', admin_name: '', admin_password: temporaryPassword() });
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const action = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const created = await action.run(() =>
      request<{ vendor: Vendor; admin: { username: string } }>('POST', '/api/godmode/vendors', {
        body: {
          name: form.name.trim(),
          admin_username: form.admin_username.trim(),
          admin_name: form.admin_name.trim() || null,
          admin_password: form.admin_password,
        },
      }),
    );
    if (!created) return;
    setSecret({ title: `Sign-in details for ${created.vendor.name}'s admin`, username: created.admin.username, password: form.admin_password });
    setForm({ name: '', admin_username: '', admin_name: '', admin_password: temporaryPassword() });
    vendors.reload();
  }

  const rows = vendors.data ?? [];
  return (
    <>
      <PageHead title="Printing vendors" description="Printing companies on the platform. Brands choose which of them to work with; each vendor only sees the jobs offered to it." />
      <div className="stack">
        {secret ? <SecretCard title={secret.title} username={secret.username} password={secret.password} onDone={() => setSecret(null)} /> : null}
        <div className="grid split">
          <section className="panel scroll" aria-labelledby="vendors-title">
            <header>
              <h3 id="vendors-title">Vendors</h3>
            </header>
            {vendors.error ? <ErrorNote message={vendors.error} onRetry={vendors.reload} /> : null}
            {vendors.loading && !vendors.data ? <Loading /> : null}
            {vendors.data && rows.length === 0 ? <Empty>No vendors yet.</Empty> : null}
            {rows.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Team</th>
                    <th>Brands</th>
                    <th>Presses</th>
                    <th>Jobs</th>
                    <th>Added</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((v) => (
                    <tr key={v.id}>
                      <td>
                        <b>{v.name}</b>
                      </td>
                      <td className="small">
                        {v.admins} admin{v.admins === 1 ? '' : 's'} · {v.operators} operator{v.operators === 1 ? '' : 's'}
                      </td>
                      <td className="num">{v.brands}</td>
                      <td className="num">{v.presses}</td>
                      <td className="num">{v.jobs}</td>
                      <td>{formatDate(v.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>
          <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="new-vendor-title">
            <h3 id="new-vendor-title">Add a printing vendor</h3>
            <div className="field">
              <label htmlFor="vendor-name">Company name</label>
              <input id="vendor-name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="vendor-admin-user">First admin: username or email</label>
              <input id="vendor-admin-user" autoCapitalize="none" spellCheck={false} value={form.admin_username} onChange={(e) => setForm({ ...form, admin_username: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="vendor-admin-name">First admin: name</label>
              <input id="vendor-admin-name" maxLength={120} value={form.admin_name} onChange={(e) => setForm({ ...form, admin_name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="vendor-admin-pass">Temporary password</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input id="vendor-admin-pass" className="mono" autoComplete="off" value={form.admin_password} onChange={(e) => setForm({ ...form, admin_password: e.target.value })} />
                <button type="button" className="btn small" onClick={() => setForm({ ...form, admin_password: temporaryPassword() })}>
                  New
                </button>
              </div>
            </div>
            {action.error ? (
              <p className="notice error" role="alert">
                {action.error}
              </p>
            ) : null}
            <button
              type="submit"
              className="btn primary"
              disabled={action.busy || !form.name.trim() || form.admin_username.trim().length < 3 || form.admin_password.length < 10}
            >
              {action.busy ? 'Creating…' : 'Create vendor and admin'}
            </button>
            <p className="small muted">This asks for a fresh authenticator code when Godmode has one set.</p>
          </form>
        </div>
        <p className="small muted">
          A vendor's presses are approved on the <Link to="/godmode/presses">Press approvals</Link> page.
        </p>
      </div>
    </>
  );
}
