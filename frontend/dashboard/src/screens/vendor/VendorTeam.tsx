import { useState, type FormEvent } from 'react';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, ROLE_LABELS, temporaryPassword } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { VendorMember, VendorRole } from '../../lib/types';

export default function VendorTeam() {
  const toast = useToast();
  const { account } = useSession();
  const team = useLoad((signal) => request<VendorMember[]>('GET', '/api/vendor/team', { signal }), []);
  const [invite, setInvite] = useState({ role: 'vendor_operator' as VendorRole, username: '', name: '', password: temporaryPassword() });
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const add = useAction();
  const members = team.data ?? [];

  async function submit(event: FormEvent) {
    event.preventDefault();
    const created = await add.run(() =>
      request<VendorMember>('POST', '/api/vendor/team', {
        body: { username: invite.username.trim(), name: invite.name.trim() || null, role: invite.role, password: invite.password },
      }),
    );
    if (!created) return;
    team.setData((list) => [...(list ?? []), created]);
    setSecret({ title: `Sign-in details for ${created.name || created.username}`, username: created.username, password: invite.password });
    setInvite({ ...invite, username: '', name: '', password: temporaryPassword() });
  }

  async function remove(m: VendorMember) {
    if (!window.confirm(`Remove ${m.username}? They'll be signed out and lose access straight away.`)) return;
    try {
      await request('DELETE', `/api/vendor/team/${m.id}`);
      team.setData((list) => (list ?? []).filter((x) => x.id !== m.id));
      toast(`Removed ${m.username}`);
    } catch (err) {
      toast(errorText(err));
    }
  }

  const problem =
    invite.username.trim().length < 3
      ? 'Enter a username or email (3+ characters).'
      : /\s/.test(invite.username.trim())
        ? "Usernames can't contain spaces."
        : invite.password.length < 10
          ? 'Temporary passwords need at least 10 characters.'
          : null;

  return (
    <>
      <PageHead title="Team" description="Add the people at your company who work on label jobs. Operators report rejected and voided labels; admins do everything else." />
      <div className="grid split">
        <div className="stack">
          {secret ? <SecretCard title={secret.title} username={secret.username} password={secret.password} onDone={() => setSecret(null)} /> : null}
          <section className="panel scroll" aria-labelledby="vteam-title">
            <header>
              <h3 id="vteam-title">People at your company</h3>
            </header>
            {team.error ? <ErrorNote message={team.error} onRetry={team.reload} /> : null}
            {team.loading && !team.data ? <Loading /> : null}
            {team.data && members.length === 0 ? <Empty>Nobody yet.</Empty> : null}
            {members.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Role</th>
                    <th>Added</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id}>
                      <td>
                        <b>{m.name || m.username}</b> {account?.id === m.id ? <Chip tone="neutral">You</Chip> : null}
                        <div className="small muted mono">{m.username}</div>
                      </td>
                      <td>
                        <Chip tone="neutral">{ROLE_LABELS[m.role]}</Chip>
                        {m.must_change_password ? <div className="small muted">Hasn't signed in yet</div> : null}
                      </td>
                      <td>{formatDate(m.created_at)}</td>
                      <td>
                        {account?.id === m.id ? null : (
                          <button type="button" className="btn small danger" onClick={() => void remove(m)}>
                            Remove
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>
        </div>

        <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="vinvite-title">
          <h3 id="vinvite-title">Add someone</h3>
          <div className="field">
            <label htmlFor="vinv-role">Role</label>
            <select id="vinv-role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as VendorRole })}>
              <option value="vendor_operator">Vendor operator</option>
              <option value="vendor_admin">Vendor admin</option>
            </select>
            <span className="hint">
              {invite.role === 'vendor_admin'
                ? 'Can accept and close jobs, download print files, declare what printed, and manage the team. Needs an authenticator app.'
                : 'Can see jobs and report rejected or voided labels. No print files, no artwork.'}
            </span>
          </div>
          <div className="field">
            <label htmlFor="vinv-user">Username or email</label>
            <input id="vinv-user" autoCapitalize="none" spellCheck={false} value={invite.username} onChange={(e) => setInvite({ ...invite, username: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="vinv-name">Name</label>
            <input id="vinv-name" maxLength={120} value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} />
          </div>
          <div className="field">
            <label htmlFor="vinv-pass">Temporary password</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input id="vinv-pass" className="mono" autoComplete="off" value={invite.password} onChange={(e) => setInvite({ ...invite, password: e.target.value })} />
              <button type="button" className="btn small" onClick={() => setInvite({ ...invite, password: temporaryPassword() })}>
                New
              </button>
            </div>
            <span className="hint">They replace it the first time they sign in.</span>
          </div>
          {add.error ? (
            <p className="notice error" role="alert">
              {add.error}
            </p>
          ) : null}
          <button type="submit" className="btn primary" disabled={add.busy || Boolean(problem)}>
            {add.busy ? 'Adding…' : 'Add to team'}
          </button>
          {problem ? <span className="small muted">{problem}</span> : null}
        </form>
      </div>
    </>
  );
}
