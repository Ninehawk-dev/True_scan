import { useState, type FormEvent } from 'react';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, PERMISSION_LABELS, PERMISSION_SHORT, ROLE_LABELS, temporaryPassword } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { PERMISSIONS, type Permission, type TeamMember } from '../../lib/types';

type TeamRole = TeamMember['role'];

function canText(m: TeamMember): string {
  if (m.role === 'brand_admin') return 'Everything, including team access';
  if (m.role === 'partner') return 'Assigned print jobs: placement and print files';
  return m.permissions.length ? m.permissions.map((p) => PERMISSION_SHORT[p]).join(' · ') : 'Nothing yet';
}

function PermissionBoxes({ idPrefix, value, onChange }: { idPrefix: string; value: Permission[]; onChange(value: Permission[]): void }) {
  return (
    <fieldset className="grid" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
      <legend className="small" style={{ fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
        Brand member can
      </legend>
      {PERMISSIONS.map((p) => (
        <label key={p} className="check" htmlFor={`${idPrefix}-${p}`}>
          <input
            id={`${idPrefix}-${p}`}
            type="checkbox"
            checked={value.includes(p)}
            onChange={(e) => onChange(e.target.checked ? [...value, p] : value.filter((x) => x !== p))}
          />
          {PERMISSION_LABELS[p]}
        </label>
      ))}
    </fieldset>
  );
}

export default function Team() {
  const api = useBrandApi();
  const toast = useToast();
  const { account } = useSession();
  const team = useLoad((signal) => api.get<TeamMember[]>('/api/brand/team', undefined, signal), [api]);
  const [invite, setInvite] = useState({
    role: 'brand_member' as TeamRole,
    username: '',
    name: '',
    company: '',
    permissions: ['labels', 'scans'] as Permission[],
    password: temporaryPassword(),
  });
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{ name: string; role: TeamRole; permissions: Permission[] }>({ name: '', role: 'brand_member', permissions: [] });
  const add = useAction();
  const edit = useAction();
  const members = team.data ?? [];
  const editing = members.find((m) => m.id === editId);
  const isSelf = (m: TeamMember) => account?.id === m.id;

  async function submitInvite(event: FormEvent) {
    event.preventDefault();
    const created = await add.run(() =>
      api.post<TeamMember>('/api/brand/team', {
        username: invite.username.trim(),
        name: invite.name.trim() || null,
        company: invite.role === 'partner' ? invite.company.trim() || null : null,
        role: invite.role,
        permissions: invite.role === 'brand_member' ? invite.permissions : [],
        password: invite.password,
      }),
    );
    if (!created) return;
    team.setData((list) => [...(list ?? []), created]);
    setSecret({ title: `Sign-in details for ${created.company || created.name || created.username}`, username: created.username, password: invite.password });
    setInvite({ ...invite, username: '', name: '', company: '', password: temporaryPassword() });
  }

  function startEdit(m: TeamMember) {
    edit.setError(null);
    setEditId(m.id);
    setEditDraft({ name: m.name ?? '', role: m.role, permissions: m.permissions });
  }

  async function saveEdit() {
    if (!editing) return;
    const updated = await edit.run(() =>
      api.patch<TeamMember>(`/api/brand/team/${editing.id}`, {
        name: editDraft.name.trim() || null,
        ...(isSelf(editing) ? {} : { role: editDraft.role }),
        permissions: editDraft.permissions,
      }),
    );
    if (!updated) return;
    team.setData((list) => (list ?? []).map((m) => (m.id === updated.id ? updated : m)));
    toast(`Updated ${updated.username}`);
    setEditId(null);
  }

  async function resetPassword() {
    if (!editing) return;
    if (!window.confirm(`Reset ${editing.username}'s password? They'll be signed out and must choose a new one.`)) return;
    const password = temporaryPassword();
    const updated = await edit.run(() => api.patch<TeamMember>(`/api/brand/team/${editing.id}`, { new_password: password }));
    if (!updated) return;
    team.setData((list) => (list ?? []).map((m) => (m.id === updated.id ? updated : m)));
    setSecret({ title: `New temporary password for ${updated.username}`, username: updated.username, password });
    setEditId(null);
  }

  async function remove() {
    if (!editing) return;
    if (!window.confirm(`Remove ${editing.username}? They'll be signed out and lose access straight away.`)) return;
    try {
      await api.del(`/api/brand/team/${editing.id}`);
      team.setData((list) => (list ?? []).filter((m) => m.id !== editing.id));
      toast(`Removed ${editing.username}`);
      setEditId(null);
    } catch (err) {
      toast(errorText(err));
    }
  }

  const inviteProblem =
    invite.username.trim().length < 3
      ? 'Enter a username or email (3+ characters).'
      : /\s/.test(invite.username.trim())
        ? "Usernames can't contain spaces."
        : invite.password.length < 10
          ? 'Temporary passwords need at least 10 characters.'
          : invite.role === 'partner' && !invite.company.trim()
            ? 'Add the printing company name.'
            : null;

  return (
    <>
      <PageHead title="Team & access" description="Share access with colleagues and printing partners. Each person only sees what you allow." />
      <div className="grid split">
        <div className="stack">
          {secret ? <SecretCard title={secret.title} username={secret.username} password={secret.password} onDone={() => setSecret(null)} /> : null}
          <section className="panel scroll" aria-labelledby="team-title">
            <header>
              <h3 id="team-title">People with access</h3>
            </header>
            {team.error ? <ErrorNote message={team.error} onRetry={team.reload} /> : null}
            {team.loading && !team.data ? <Loading /> : null}
            {team.data && members.length === 0 ? <Empty>Only Godmode can see this brand so far.</Empty> : null}
            {members.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Person or company</th>
                    <th>Role</th>
                    <th>Can</th>
                    <th>Added</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} aria-selected={editId === m.id}>
                      <td>
                        <b>{m.company || m.name || m.username}</b> {isSelf(m) ? <Chip tone="neutral">You</Chip> : null}
                        <div className="small muted mono">{m.username}</div>
                      </td>
                      <td>
                        <Chip tone={m.role === 'partner' ? 'warn' : 'neutral'}>{ROLE_LABELS[m.role]}</Chip>
                        {m.must_change_password ? (
                          <div className="small muted" style={{ marginTop: 2 }}>
                            Hasn't signed in yet
                          </div>
                        ) : null}
                      </td>
                      <td className="wrap small">{canText(m)}</td>
                      <td>{formatDate(m.created_at)}</td>
                      <td>
                        <button type="button" className="btn small" onClick={() => startEdit(m)}>
                          Edit
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>

          {editing ? (
            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="edit-title">
              <header style={{ margin: 0 }}>
                <h3 id="edit-title">Edit {editing.username}</h3>
                <button type="button" className="btn small" onClick={() => setEditId(null)}>
                  Close
                </button>
              </header>
              <div className="inline">
                <div className="field">
                  <label htmlFor="edit-name">Name</label>
                  <input id="edit-name" maxLength={120} value={editDraft.name} onChange={(e) => setEditDraft({ ...editDraft, name: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="edit-role">Role</label>
                  <select
                    id="edit-role"
                    value={editDraft.role}
                    disabled={isSelf(editing)}
                    onChange={(e) => setEditDraft({ ...editDraft, role: e.target.value as TeamRole })}
                  >
                    <option value="brand_member">Brand member</option>
                    <option value="brand_admin">Brand admin</option>
                    <option value="partner">Printing partner</option>
                  </select>
                  {isSelf(editing) ? <span className="hint">You can't change your own role.</span> : null}
                </div>
              </div>
              {editDraft.role === 'brand_member' ? (
                <PermissionBoxes idPrefix="edit-perm" value={editDraft.permissions} onChange={(permissions) => setEditDraft({ ...editDraft, permissions })} />
              ) : null}
              {edit.error ? (
                <p className="notice error" role="alert">
                  {edit.error}
                </p>
              ) : null}
              <div className="actions">
                <button type="button" className="btn primary" disabled={edit.busy} onClick={() => void saveEdit()}>
                  {edit.busy ? 'Saving…' : 'Save changes'}
                </button>
                <button type="button" className="btn" disabled={edit.busy} onClick={() => void resetPassword()}>
                  Reset password
                </button>
                {isSelf(editing) ? null : (
                  <button type="button" className="btn danger" disabled={edit.busy} onClick={() => void remove()}>
                    Remove access
                  </button>
                )}
              </div>
              <p className="small muted">Changing someone's role or password signs them out everywhere.</p>
            </section>
          ) : null}
        </div>

        <form className="panel grid" style={{ gap: 12 }} onSubmit={submitInvite} aria-labelledby="invite-title">
          <h3 id="invite-title">Add someone</h3>
          <div className="field">
            <label htmlFor="inv-role">Role</label>
            <select id="inv-role" value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value as TeamRole })}>
              <option value="brand_member">Brand member</option>
              <option value="brand_admin">Brand admin</option>
              <option value="partner">Printing partner</option>
            </select>
            <span className="hint">
              {invite.role === 'partner'
                ? 'Sees only the print jobs you assign: placing the code in artwork and downloading print files.'
                : invite.role === 'brand_admin'
                  ? 'Full access to this brand, including adding people.'
                  : 'Only the areas you tick below.'}
            </span>
          </div>
          <div className="field">
            <label htmlFor="inv-user">Username or email</label>
            <input id="inv-user" autoCapitalize="none" spellCheck={false} value={invite.username} onChange={(e) => setInvite({ ...invite, username: e.target.value })} placeholder="name@company.com" />
          </div>
          <div className="field">
            <label htmlFor="inv-name">Name</label>
            <input id="inv-name" maxLength={120} value={invite.name} onChange={(e) => setInvite({ ...invite, name: e.target.value })} />
          </div>
          {invite.role === 'partner' ? (
            <div className="field">
              <label htmlFor="inv-company">Printing company</label>
              <input id="inv-company" maxLength={120} value={invite.company} onChange={(e) => setInvite({ ...invite, company: e.target.value })} placeholder="e.g. PrintWorks, Indore" />
            </div>
          ) : null}
          {invite.role === 'brand_member' ? (
            <PermissionBoxes idPrefix="perm" value={invite.permissions} onChange={(permissions) => setInvite({ ...invite, permissions })} />
          ) : null}
          <div className="field">
            <label htmlFor="inv-pass">Temporary password</label>
            <div style={{ display: 'flex', gap: 6 }}>
              <input id="inv-pass" className="mono" autoComplete="off" value={invite.password} onChange={(e) => setInvite({ ...invite, password: e.target.value })} />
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
          <button type="submit" className="btn primary" disabled={add.busy || Boolean(inviteProblem)}>
            {add.busy ? 'Adding…' : 'Add to team'}
          </button>
          {inviteProblem ? <span className="small muted">{inviteProblem}</span> : null}
        </form>
      </div>
    </>
  );
}
