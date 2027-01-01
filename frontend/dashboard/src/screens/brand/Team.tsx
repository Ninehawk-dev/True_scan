import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import RowMenu, { type MenuItem } from '../../components/RowMenu';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { PERMISSION_LABELS, PERMISSION_SHORT, ROLE_LABELS, temporaryPassword } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { PERMISSIONS, type Permission, type TeamMember } from '../../lib/types';

type TeamRole = TeamMember['role'];
type Dialog = { kind: 'reset' | 'suspend' | 'reactivate' | 'remove'; member: TeamMember };

const blankInvite = () => ({ role: 'brand_member' as TeamRole, username: '', name: '', permissions: ['labels', 'scans'] as Permission[], password: temporaryPassword() });

function canText(m: TeamMember): string {
  if (m.role === 'brand_admin') return 'Everything, including team access';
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

/** One short line saying whether this person can sign in, and whether they have finished setting up. */
function SignInState({ m }: { m: TeamMember }) {
  if (m.status === 'suspended') return <Chip tone="bad">Suspended</Chip>;
  return (
    <>
      <Chip tone="ok">Active</Chip>
      {m.must_change_password ? (
        <div className="small muted" style={{ marginTop: 2, whiteSpace: 'normal' }}>
          Has a temporary password
        </div>
      ) : null}
      {m.role === 'brand_admin' && m.mfa_enrolled === false && !m.must_change_password ? (
        <div className="small muted" style={{ marginTop: 2, whiteSpace: 'normal' }}>
          No authenticator yet
        </div>
      ) : null}
    </>
  );
}

export default function Team() {
  const api = useBrandApi();
  const toast = useToast();
  const { account } = useSession();
  const navigate = useNavigate();
  const team = useLoad((signal) => api.get<TeamMember[]>('/api/brand/team', undefined, signal), [api]);
  const [invite, setInvite] = useState(blankInvite);
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const [editId, setEditId] = useState<number | null>(null);
  const [editDraft, setEditDraft] = useState<{ name: string; role: TeamRole; permissions: Permission[] }>({ name: '', role: 'brand_member', permissions: [] });
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const add = useAction();
  const edit = useAction();
  const act = useAction();
  const members = team.data ?? [];
  const editing = members.find((m) => m.id === editId);
  const editPanel = useRef<HTMLElement>(null);
  const secretPlace = useRef<HTMLDivElement>(null);
  // What was asked for opens away from the row that was pressed: bring it into view, with the cursor in it.
  useEffect(() => {
    if (editId === null) return;
    editPanel.current?.scrollIntoView?.({ block: 'nearest' });
    editPanel.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [editId]);
  useEffect(() => {
    if (secret) secretPlace.current?.scrollIntoView?.({ block: 'nearest' });
  }, [secret]);
  const isSelf = (m: TeamMember) => account?.id === m.id;
  const replace = (updated: TeamMember) => team.setData((list) => (list ?? []).map((m) => (m.id === updated.id ? updated : m)));

  async function submitInvite(event: FormEvent) {
    event.preventDefault();
    const created = await add.run(() =>
      api.post<TeamMember>('/api/brand/team', {
        username: invite.username.trim(),
        name: invite.name.trim() || null,
        role: invite.role,
        permissions: invite.role === 'brand_member' ? invite.permissions : [],
        password: invite.password,
      }),
    );
    if (!created) return;
    team.setData((list) => [...(list ?? []), created]);
    setSecret({ title: `Sign-in details for ${created.name || created.username}`, username: created.username, password: invite.password });
    // The next person is not an admin just because the last one was.
    setInvite({ ...blankInvite(), password: temporaryPassword() });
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
    replace(updated);
    toast(`Updated ${updated.username}`);
    setEditId(null);
  }

  function closeDialog() {
    setDialog(null);
    act.setError(null);
  }

  async function confirm() {
    if (!dialog) return;
    const { kind, member } = dialog;
    let password = '';
    const result = await act.run(async () => {
      if (kind === 'reset') {
        password = temporaryPassword();
        return api.patch<TeamMember>(`/api/brand/team/${member.id}`, { new_password: password });
      }
      if (kind === 'suspend') return api.post<TeamMember>(`/api/brand/team/${member.id}/suspend`, {});
      if (kind === 'reactivate') return api.post<TeamMember>(`/api/brand/team/${member.id}/reactivate`, {});
      await api.del(`/api/brand/team/${member.id}`);
      return null;
    });
    if (result === undefined) return; // failed: the dialog shows why
    closeDialog();
    if (kind === 'remove') {
      team.setData((list) => (list ?? []).filter((m) => m.id !== member.id));
      if (editId === member.id) setEditId(null);
      toast(`Removed ${member.username}`);
      return;
    }
    if (result) replace(result);
    if (kind === 'reset' && result) setSecret({ title: `New temporary password for ${result.username}`, username: result.username, password });
    toast(kind === 'suspend' ? `Suspended ${member.username}` : kind === 'reactivate' ? `${member.username} can sign in again` : `Password reset for ${member.username}`);
  }

  function itemsFor(m: TeamMember): MenuItem[] {
    const self = isSelf(m);
    return [
      { label: 'Edit access', onSelect: () => startEdit(m) },
      isSelf(m)
        ? { label: 'Change my password', onSelect: () => navigate('/change-password') }
        : { label: 'Reset password', onSelect: () => setDialog({ kind: 'reset', member: m }) },
      m.status === 'suspended'
        ? { label: 'Let them sign in again', onSelect: () => setDialog({ kind: 'reactivate', member: m }) }
        : { label: 'Suspend', disabled: self, note: self ? "You can't suspend yourself" : undefined, onSelect: () => setDialog({ kind: 'suspend', member: m }) },
      { label: 'Remove access', danger: true, disabled: self, note: self ? "You can't remove yourself" : undefined, onSelect: () => setDialog({ kind: 'remove', member: m }) },
    ];
  }

  const inviteProblem =
    invite.username.trim().length < 3
      ? 'Enter a username or email (3+ characters).'
      : /\s/.test(invite.username.trim())
        ? "Usernames can't contain spaces."
        : invite.password.length < 10
          ? 'Temporary passwords need at least 10 characters.'
          : null;

  const common = { busy: act.busy, error: act.error, onCancel: closeDialog, onConfirm: () => void confirm() };
  const who = dialog ? dialog.member.name || dialog.member.username : '';

  return (
    <>
      <PageHead
        title="Team & access"
        description={
          <>
            Share access with colleagues. Each person only sees what you allow. Printing vendors aren't added here: you engage them in{' '}
            <Link to="/brand/vendors">Printing vendors</Link>.
          </>
        }
      />
      <div className="grid split">
        <div className="stack">
          {secret ? (
            <div ref={secretPlace}>
              <SecretCard title={secret.title} username={secret.username} password={secret.password} onDone={() => setSecret(null)} />
            </div>
          ) : null}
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
                    <th>Can</th>
                    <th>Sign-in</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} aria-selected={editId === m.id} className={m.status === 'suspended' ? 'dim' : undefined}>
                      <td>
                        <b>{m.name || m.username}</b> {isSelf(m) ? <Chip tone="neutral">You</Chip> : null}
                        <div className="small muted wrap-any">{m.username}</div>
                        <div style={{ marginTop: 3 }}>
                          <Chip tone="neutral">{ROLE_LABELS[m.role]}</Chip>
                        </div>
                      </td>
                      <td className="wrap small">{canText(m)}</td>
                      <td>
                        <SignInState m={m} />
                      </td>
                      <td>
                        <RowMenu label={`Actions for ${m.username}`} items={itemsFor(m)} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}
          </section>

          {editing ? (
            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="edit-title" ref={editPanel}>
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
              </div>
              <p className="small muted">Changing someone's role signs them out everywhere. Reset password, suspend and remove are in the ⋯ menu on their row.</p>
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
            </select>
            <span className="hint">
              {invite.role === 'brand_admin'
                ? 'Full access to this brand, including adding people, vendors and print jobs. Needs an authenticator app.'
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

      {dialog?.kind === 'reset' ? (
        <ConfirmDialog {...common} title={`Reset ${who}'s password?`} confirmLabel="Reset password">
          <p>A new temporary password is made and shown to you once. They are signed out everywhere and choose their own at the next sign-in.</p>
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'suspend' ? (
        <ConfirmDialog {...common} title={`Suspend ${who}?`} confirmLabel="Suspend">
          <p>They are signed out now and can't sign in until you switch them back on. Nothing they made is deleted.</p>
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'reactivate' ? (
        <ConfirmDialog {...common} title={`Let ${who} sign in again?`} confirmLabel="Switch back on">
          <p>They can sign in with their existing password.</p>
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'remove' ? (
        <ConfirmDialog {...common} danger title={`Remove ${who}?`} confirmLabel="Remove access" typeToConfirm={dialog.member.username}>
          <p>They are signed out and lose access straight away. This can't be undone. To keep the account but block it, suspend it instead.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
