import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, temporaryPassword } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import type { Press, Vendor } from '../../lib/types';
import { PRESS_STATUS, TECHNOLOGY_LABELS } from '../vendor/Presses';
import { OrgStatusChip } from './parts';

/** Every press (or one vendor's), waiting ones first, with approve / don't approve. `onDecided` lets a parent page reload. */
export function PressQueue({ vendorId, onDecided }: { vendorId?: number; onDecided?: () => void }) {
  const toast = useToast();
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/godmode/presses', { signal }), []);
  const [working, setWorking] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<Press | null>(null);
  const action = useAction();

  async function decide(p: Press, decision: 'approved' | 'rejected', note: string | null = null) {
    setWorking(p.id);
    try {
      await request('POST', `/api/godmode/presses/${p.id}/decision`, { body: { decision, note: note?.trim() || null } });
      toast(`${p.name} ${decision === 'approved' ? 'approved' : 'not approved'}`);
      presses.reload();
      onDecided?.();
      return true;
    } catch (err) {
      toast(errorText(err));
      return false;
    } finally {
      setWorking(null);
    }
  }

  // Waiting ones first: those are the ones that need a decision.
  const rows = [...(presses.data ?? [])]
    .filter((p) => vendorId === undefined || p.vendor_id === vendorId)
    .sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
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
                <td className="wrap">
                  <b>{p.name}</b>
                  <div className="small muted">{[p.dpi ? `${p.dpi} dpi` : null, p.substrate].filter(Boolean).join(' · ')}</div>
                  {p.notes ? <div className="small muted">{p.notes}</div> : null}
                  {p.status === 'rejected' && p.decision_note ? <div className="small muted">You wrote: {p.decision_note}</div> : null}
                  {p.status === 'pending' && p.previous_decision_note ? (
                    <div className="small muted">
                      Sent again{p.resubmitted_at ? ` ${formatDate(p.resubmitted_at)}` : ''}. Last time: {p.previous_decision_note}
                    </div>
                  ) : null}
                </td>
                <td>
                  <Link to={`/godmode/vendors/${p.vendor_id}`}>{p.vendor_name ?? '—'}</Link>
                </td>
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
                      <button type="button" className="btn small" disabled={working !== null} onClick={() => setRejecting(p)}>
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
      {rejecting ? (
        <ConfirmDialog
          title={`Don't approve ${rejecting.name}?`}
          confirmLabel="Don't approve"
          danger
          busy={action.busy}
          reason={{ label: 'Why? The vendor will see this.', required: true, maxLength: 300, hint: 'For example: "Send the press model and a recent print sample."' }}
          onCancel={() => setRejecting(null)}
          onConfirm={(note) => {
            void action.run(async () => {
              if (await decide(rejecting, 'rejected', note)) setRejecting(null);
            });
          }}
        >
          <p>{rejecting.vendor_name ?? 'The vendor'} can't accept print jobs on this press until it is approved.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

export default function Vendors() {
  const toast = useToast();
  const vendors = useLoad((signal) => request<Vendor[]>('GET', '/api/godmode/vendors', { signal }), []);
  const navigate = useNavigate();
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
    toast(`Created ${created.vendor.name}`);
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
                    <tr key={v.id} className="link" onClick={() => navigate(`/godmode/vendors/${v.id}`)}>
                      <td>
                        <Link to={`/godmode/vendors/${v.id}`} onClick={(e) => e.stopPropagation()}>
                          <b>{v.name}</b>
                        </Link>{' '}
                        {v.status === 'suspended' ? <OrgStatusChip status="suspended" /> : null}
                        {v.admins === 0 ? <Chip tone="warn">no active admin</Chip> : null}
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
          {/* The next vendor's password must not stand beside the one that is being passed on. */}
          <form hidden={Boolean(secret)} className="panel grid" style={{ gap: 12, display: secret ? 'none' : undefined }} onSubmit={submit} aria-labelledby="new-vendor-title">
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
