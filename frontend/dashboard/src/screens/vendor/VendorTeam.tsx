import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import RowMenu, { type MenuItem } from '../../components/RowMenu';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { request } from '../../lib/api';
import { ROLE_LABELS, temporaryPassword } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { VendorMember, VendorRole } from '../../lib/types';

type Dialog = { kind: 'reset' | 'suspend' | 'reactivate' | 'remove'; member: VendorMember };

function SignInState({ m }: { m: VendorMember }) {
  if (m.status === 'suspended') return <Chip tone="bad">Suspended</Chip>;
  return (
    <>
      <Chip tone="ok">Active</Chip>
      {m.must_change_password ? <div className="small muted" style={{ whiteSpace: 'normal' }}>Has a temporary password</div> : null}
      {m.role === 'vendor_admin' && m.mfa_enrolled === false && !m.must_change_password ? <div className="small muted" style={{ whiteSpace: 'normal' }}>No authenticator yet</div> : null}
    </>
  );
}

export default function VendorTeam() {
  const toast = useToast();
  const { account } = useSession();
  const team = useLoad((signal) => request<VendorMember[]>('GET', '/api/vendor/team', { signal }), []);
  const [invite, setInvite] = useState({ role: 'vendor_operator' as VendorRole, username: '', name: '', password: temporaryPassword() });
  const navigate = useNavigate();
  /** One card per person, until it is put away: the next person must not push out a password nobody has noted yet. */
  const [secrets, setSecrets] = useState<{ title: string; username: string; password: string }[]>([]);
  const secretPlace = useRef<HTMLDivElement>(null);
  const addSecret = (card: { title: string; username: string; password: string }) => setSecrets((list) => [card, ...list.filter((c) => c.username !== card.username)]);
  // On a phone the card would otherwise appear above the part that is in view.
  useEffect(() => {
    if (secrets.length) secretPlace.current?.scrollIntoView?.({ block: 'nearest' });
  }, [secrets]);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const add = useAction();
  const act = useAction();
  const members = team.data ?? [];
  const isSelf = (m: VendorMember) => account?.id === m.id;
  const replace = (updated: VendorMember) => team.setData((list) => (list ?? []).map((m) => (m.id === updated.id ? { ...m, ...updated } : m)));

  async function submit(event: FormEvent) {
    event.preventDefault();
    const created = await add.run(() =>
      request<VendorMember>('POST', '/api/vendor/team', {
        body: { username: invite.username.trim(), name: invite.name.trim() || null, role: invite.role, password: invite.password },
      }),
    );
    if (!created) return;
    team.setData((list) => [...(list ?? []), created]);
    addSecret({ title: `Sign-in details for ${created.name || created.username}`, username: created.username, password: invite.password });
    setInvite({ role: 'vendor_operator', username: '', name: '', password: temporaryPassword() });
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
        return request<VendorMember>('POST', `/api/vendor/team/${member.id}/reset-password`, { body: { temp_password: password } });
      }
      if (kind === 'suspend') return request<VendorMember>('POST', `/api/vendor/team/${member.id}/suspend`, { body: {} });
      if (kind === 'reactivate') return request<VendorMember>('POST', `/api/vendor/team/${member.id}/reactivate`, { body: {} });
      await request('DELETE', `/api/vendor/team/${member.id}`);
      return null;
    });
    if (result === undefined) return; // failed: the dialog shows why
    closeDialog();
    if (kind === 'remove') {
      team.setData((list) => (list ?? []).filter((m) => m.id !== member.id));
      toast(`Removed ${member.username}`);
      return;
    }
    if (result) replace(result);
    if (kind === 'reset') addSecret({ title: `New temporary password for ${member.username}`, username: member.username, password });
    toast(kind === 'suspend' ? `Suspended ${member.username}` : kind === 'reactivate' ? `${member.username} can sign in again` : `Password reset for ${member.username}`);
  }

  function itemsFor(m: VendorMember): MenuItem[] {
    const self = isSelf(m);
    return [
      self
        ? { label: 'Change my password', onSelect: () => navigate('/change-password') }
        : { label: 'Reset password', onSelect: () => setDialog({ kind: 'reset', member: m }) },
      m.status === 'suspended'
        ? { label: 'Let them sign in again', onSelect: () => setDialog({ kind: 'reactivate', member: m }) }
        : { label: 'Suspend', disabled: self, note: self ? "You can't suspend yourself" : undefined, onSelect: () => setDialog({ kind: 'suspend', member: m }) },
      { label: 'Remove access', danger: true, disabled: self, note: self ? "You can't remove yourself" : undefined, onSelect: () => setDialog({ kind: 'remove', member: m }) },
    ];
  }

  const problem =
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
      <PageHead title="Team" description="Add the people at your company who work on label jobs. Operators report rejected and voided labels; admins do everything else." />
      <div className="grid split">
        <div className="stack">
          {secrets.length > 0 ? (
            <div ref={secretPlace} className="stack">
              {secrets.map((c) => (
                <SecretCard key={c.username} title={c.title} username={c.username} password={c.password} onDone={() => setSecrets((list) => list.filter((x) => x !== c))} />
              ))}
            </div>
          ) : null}
          <section className="panel scroll" aria-labelledby="vteam-title">
            <header>
              <h3 id="vteam-title">People at your company</h3>
            </header>
            {team.error ? <ErrorNote message={team.error} onRetry={team.reload} /> : null}
            {team.loading && !team.data ? <Loading /> : null}
            {team.data && members.length === 0 ? <Empty>Nobody yet.</Empty> : null}
            {members.length > 0 ? (
              <table className="cards">
                <thead>
                  <tr>
                    <th>Person</th>
                    <th>Sign-in</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {members.map((m) => (
                    <tr key={m.id} className={m.status === 'suspended' ? 'dim' : undefined}>
                      <td>
                        <b>{m.name || m.username}</b> {isSelf(m) ? <Chip tone="neutral">You</Chip> : null}
                        <div className="small muted wrap-any">{m.username}</div>
                        <div style={{ marginTop: 3 }}>
                          <Chip tone="neutral">{ROLE_LABELS[m.role]}</Chip>
                        </div>
                      </td>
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
            <label htmlFor="vinv-name">Name (optional)</label>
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

      {dialog?.kind === 'reset' ? (
        <ConfirmDialog {...common} title={`Reset ${who}'s password?`} confirmLabel="Reset password">
          <p>A new temporary password is made and shown to you once. They are signed out everywhere and choose their own at the next sign-in.</p>
        </ConfirmDialog>
      ) : null}
      {dialog?.kind === 'suspend' ? (
        <ConfirmDialog {...common} title={`Suspend ${who}?`} confirmLabel="Suspend">
          <p>They are signed out now and can't sign in until you switch them back on. Nothing they declared is deleted.</p>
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
