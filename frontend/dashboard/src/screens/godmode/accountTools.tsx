import { useState, type ReactNode } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import type { MenuItem } from '../../components/RowMenu';
import SecretCard from '../../components/SecretCard';
import { useToast } from '../../components/ui';
import { request } from '../../lib/api';
import { temporaryPassword } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import type { ToolAccount } from '../../lib/types';

type Kind = 'suspend' | 'reactivate' | 'reset-password' | 'reset-mfa' | 'remove';

const needsMfa = (a: Pick<ToolAccount, 'role'>) => a.role === 'brand_admin' || a.role === 'vendor_admin';

/**
 * What Godmode can do to one account, as a row menu plus the dialogs behind it.
 * Every action asks first; ones that can't be undone ask for the username to be typed.
 * `onChanged` runs after a change so the page can reload.
 */
export function useAccountTools(onChanged: () => void): { itemsFor(a: ToolAccount): MenuItem[]; panel: ReactNode } {
  const toast = useToast();
  const action = useAction();
  const [dialog, setDialog] = useState<{ kind: Kind; target: ToolAccount } | null>(null);
  const [secret, setSecret] = useState<{ username: string; password: string } | null>(null);

  function close() {
    setDialog(null);
    action.setError(null);
  }

  async function confirm() {
    if (!dialog) return;
    const { kind, target } = dialog;
    const path = `/api/godmode/accounts/${target.id}`;
    let password = '';
    const done = await action.run(async () => {
      if (kind === 'suspend') await request('POST', `${path}/suspend`);
      else if (kind === 'reactivate') await request('POST', `${path}/reactivate`);
      else if (kind === 'reset-mfa') await request('POST', `${path}/reset-mfa`);
      else if (kind === 'remove') await request('DELETE', path);
      else {
        password = temporaryPassword();
        await request('POST', `${path}/reset-password`, { body: { temp_password: password } });
      }
      return true;
    });
    if (!done) return;
    close();
    if (kind === 'reset-password') setSecret({ username: target.username, password });
    toast(
      kind === 'suspend'
        ? `Suspended ${target.username}`
        : kind === 'reactivate'
          ? `${target.username} can sign in again`
          : kind === 'reset-mfa'
            ? `Authenticator reset for ${target.username}`
            : kind === 'remove'
              ? `Removed ${target.username}`
              : `New temporary password set for ${target.username}`,
    );
    onChanged();
  }

  function itemsFor(a: ToolAccount): MenuItem[] {
    const suspended = a.status === 'suspended';
    const items: MenuItem[] = [{ label: 'Reset password', onSelect: () => setDialog({ kind: 'reset-password', target: a }) }];
    if (needsMfa(a) && a.mfa_enrolled) items.push({ label: 'Reset authenticator', onSelect: () => setDialog({ kind: 'reset-mfa', target: a }) });
    items.push(
      suspended
        ? { label: 'Let them sign in again', onSelect: () => setDialog({ kind: 'reactivate', target: a }) }
        : { label: 'Suspend', onSelect: () => setDialog({ kind: 'suspend', target: a }) },
    );
    items.push({ label: 'Remove permanently', danger: true, onSelect: () => setDialog({ kind: 'remove', target: a }) });
    return items;
  }

  const target = dialog?.target;
  const common = { busy: action.busy, error: action.error, onCancel: close, onConfirm: () => void confirm() };
  const panel = (
    <>
      {secret ? (
        <SecretCard title={`New sign-in details for ${secret.username}`} username={secret.username} password={secret.password} onDone={() => setSecret(null)} />
      ) : null}
      {dialog && target ? (
        dialog.kind === 'suspend' ? (
          <ConfirmDialog {...common} title={`Suspend ${target.username}?`} confirmLabel="Suspend">
            <p>They are signed out now and can't sign in until you switch them back on. Nothing they made is deleted.</p>
          </ConfirmDialog>
        ) : dialog.kind === 'reactivate' ? (
          <ConfirmDialog {...common} title={`Let ${target.username} sign in again?`} confirmLabel="Switch back on">
            <p>They can sign in with their existing password.</p>
          </ConfirmDialog>
        ) : dialog.kind === 'reset-password' ? (
          <ConfirmDialog {...common} title={`Reset ${target.username}'s password?`} confirmLabel="Reset password">
            <p>A new temporary password is made and shown to you once. They are signed out everywhere and choose their own at the next sign-in.</p>
            {target.status === 'suspended' ? (
              <p className="notice warn">They still can't sign in: this account is suspended.</p>
            ) : target.org_status === 'suspended' ? (
              <p className="notice warn">They still can't sign in: {target.org_name ?? 'their organisation'} is suspended.</p>
            ) : null}
            <p className="muted">Only do this once you're sure it's really them asking.</p>
          </ConfirmDialog>
        ) : dialog.kind === 'reset-mfa' ? (
          <ConfirmDialog {...common} title={`Reset ${target.username}'s authenticator?`} confirmLabel="Reset authenticator">
            <p>They are signed out and set up a new authenticator at the next sign-in. Only do this once you're sure it's really them asking.</p>
          </ConfirmDialog>
        ) : (
          <ConfirmDialog {...common} danger title={`Remove ${target.username}?`} confirmLabel="Remove permanently" typeToConfirm={target.username}>
            <p>This can't be undone. They are signed out everywhere and can't sign in again. To keep the account but block it, suspend it instead.</p>
          </ConfirmDialog>
        )
      ) : null}
    </>
  );
  return { itemsFor, panel };
}
