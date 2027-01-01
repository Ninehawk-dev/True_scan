import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import RowMenu from '../../components/RowMenu';
import SecretCard from '../../components/SecretCard';
import { StatusChip } from '../../components/JobAccounting';
import { Chip, Empty, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, formatNumber, PERMISSION_SHORT, ROLE_LABELS, temporaryPassword } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { GodmodeJob, OrgStatus, ToolAccount } from '../../lib/types';
import { useAccountTools } from './accountTools';

export const plural = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;

export function OrgStatusChip({ status }: { status?: OrgStatus }) {
  return status === 'suspended' ? <Chip tone="bad">Suspended</Chip> : <Chip tone="ok">Active</Chip>;
}

/** Open a brand's own dashboard as Godmode. The visit is written to the activity log first. */
export function useOpenBrand() {
  const { setViewBrand } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  return async (brand: { id: number; name: string }, to = '/brand/overview') => {
    try {
      await request('POST', '/api/godmode/view-as', { body: { brand_id: brand.id } });
      setViewBrand({ id: brand.id, name: brand.name });
      navigate(to);
    } catch (err) {
      toast(errorText(err));
    }
  };
}

function access(a: ToolAccount): string {
  if (a.role === 'brand_admin') return 'Everything in the brand';
  if (a.role === 'vendor_admin') return 'Its jobs, presses and team';
  if (a.role === 'vendor_operator') return 'Report rejected or voided labels';
  return a.permissions.length ? a.permissions.map((p) => PERMISSION_SHORT[p]).join(' · ') : 'Nothing yet';
}

function AddAdmin({ kind, id, name, startOpen, onAdded }: { kind: 'brand' | 'vendor'; id: number; name: string; startOpen: boolean; onAdded(): void }) {
  const [open, setOpen] = useState(startOpen);
  const [form, setForm] = useState({ username: '', name: '', password: temporaryPassword() });
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);
  const action = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      request('POST', `/api/godmode/${kind === 'brand' ? 'brands' : 'vendors'}/${id}/admins`, {
        body: { username: form.username.trim(), name: form.name.trim() || null, password: form.password },
      }),
    );
    if (!result) return;
    setSecret({ username: form.username.trim(), password: form.password });
    setForm({ username: '', name: '', password: temporaryPassword() });
    setOpen(false);
    onAdded();
  }

  return (
    <>
      {secret ? <SecretCard title={`Sign-in details for ${name}'s new admin`} username={secret.username} password={secret.password} onDone={() => setSecret(null)} /> : null}
      {open ? (
        <form className="panel grid" style={{ gap: 12 }} onSubmit={submit}>
          <h3>Add an admin to {name}</h3>
          <div className="inline">
            <div className="field">
              <label htmlFor="new-admin-user">Username or email</label>
              <input id="new-admin-user" autoFocus autoCapitalize="none" spellCheck={false} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="new-admin-name">Name</label>
              <input id="new-admin-name" maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
            </div>
            <div className="field">
              <label htmlFor="new-admin-pass">Temporary password</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input id="new-admin-pass" className="mono" autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} />
                <button type="button" className="btn small" onClick={() => setForm({ ...form, password: temporaryPassword() })}>
                  New
                </button>
              </div>
            </div>
          </div>
          {action.error ? (
            <p className="notice error" role="alert">
              {action.error}
            </p>
          ) : null}
          <div className="actions">
            <button type="submit" className="btn primary" disabled={action.busy || form.username.trim().length < 3 || form.password.length < 10}>
              {action.busy ? 'Adding…' : 'Add admin'}
            </button>
            <button type="button" className="btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Add an admin
          </button>
        </div>
      )}
    </>
  );
}

/** The people of one brand or vendor, with Godmode's account tools on every row. */
export function TeamPanel({ kind, orgId, orgName, orgStatus, team, reload }: { kind: 'brand' | 'vendor'; orgId: number; orgName: string; orgStatus?: OrgStatus; team: ToolAccount[]; reload(): void }) {
  const tools = useAccountTools(reload);
  const activeAdmins = team.filter((a) => (a.role === 'brand_admin' || a.role === 'vendor_admin') && a.status !== 'suspended').length;
  return (
    <>
      {tools.panel}
      {activeAdmins === 0 ? (
        <div className="notice warn" role="status">
          {orgName} has no active admin, so nobody can sign in to manage it. Add one below.
        </div>
      ) : null}
      <section className="panel scroll" aria-label="Team">
        {team.length === 0 ? (
          <Empty>No accounts yet.</Empty>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Account</th>
                <th>Role</th>
                <th>Access</th>
                <th>Authenticator</th>
                <th>Status</th>
                <th>Added</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {team.map((a) => (
                <tr key={a.id} className={a.status === 'suspended' ? 'dim' : undefined}>
                  <td>
                    <span className="mono">{a.username}</span>
                    {a.name ? <div className="small muted">{a.name}</div> : null}
                  </td>
                  <td>{ROLE_LABELS[a.role]}</td>
                  <td className="small">{access(a)}</td>
                  <td>
                    {a.role === 'brand_admin' || a.role === 'vendor_admin' ? (
                      a.mfa_enrolled ? (
                        <Chip tone="ok">On</Chip>
                      ) : (
                        <Chip tone="warn">Not set up</Chip>
                      )
                    ) : (
                      <span className="muted">Not needed</span>
                    )}
                  </td>
                  <td>
                    <OrgStatusChip status={a.status} />
                    {a.must_change_password ? <div className="small muted">on a temporary password</div> : null}
                  </td>
                  <td>{formatDate(a.created_at)}</td>
                  <td>
                    <RowMenu label={`Actions for ${a.username}`} items={tools.itemsFor({ ...a, org_status: orgStatus, org_name: orgName })} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <AddAdmin kind={kind} id={orgId} name={orgName} startOpen={activeAdmins === 0} onAdded={reload} />
    </>
  );
}

/** Print jobs of one brand, one vendor, or all of them. Each row opens the job in its brand's dashboard. */
export function JobsTable({ jobs, showBrand = true, showVendor = true, empty }: { jobs: GodmodeJob[]; showBrand?: boolean; showVendor?: boolean; empty: string }) {
  const open = useOpenBrand();
  if (jobs.length === 0) return <Empty>{empty}</Empty>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Job</th>
            {showBrand ? <th>Brand</th> : null}
            {showVendor ? <th>Vendor</th> : null}
            <th>Status</th>
            <th>Labels printed</th>
            <th>Due</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {jobs.map((j) => (
            <tr key={j.id}>
              <td className="wrap">
                <b>{j.name}</b>
                <div className="small muted">{plural(j.quantity, 'label')}</div>
              </td>
              {showBrand ? <td>{j.brand_name ?? '—'}</td> : null}
              {showVendor ? <td>{j.vendor_name ?? <span className="muted">Not assigned</span>}</td> : null}
              <td>
                <StatusChip job={j} />
                {j.overdue ? (
                  <div>
                    <Chip tone="bad">Past due</Chip>
                  </div>
                ) : null}
              </td>
              <td className="num">{j.counts ? `${formatNumber(j.counts.printed_ok)} of ${formatNumber(j.counts.assigned)}` : <span className="muted">—</span>}</td>
              <td>{formatDate(j.due_on)}</td>
              <td>
                <button type="button" className="btn small" disabled={j.legacy} title={j.legacy ? 'Made before label accounting existed' : undefined} onClick={() => void open({ id: j.brand_id, name: j.brand_name ?? 'Brand' }, `/brand/bulk/jobs/${j.id}`)}>
                  Open job
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
