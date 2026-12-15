import { useState, type FormEvent, type ReactNode } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import { useToast } from '../../components/ui';
import { request } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import type { OrgStatus } from '../../lib/types';

function RenameDialog({ kind, current, busy, error, onSave, onCancel }: { kind: string; current: string; busy: boolean; error: string | null; onSave(name: string): void; onCancel(): void }) {
  const [name, setName] = useState(current);
  function submit(event: FormEvent) {
    event.preventDefault();
    if (name.trim() && name.trim() !== current) onSave(name.trim());
  }
  return (
    <div className="scrim" role="presentation" onKeyDown={(e) => e.key === 'Escape' && !busy && onCancel()}>
      <form className="panel dialog" role="dialog" aria-modal="true" aria-labelledby="rename-title" onSubmit={submit}>
        <h3 id="rename-title">Rename this {kind}</h3>
        <div className="field">
          <label htmlFor="rename-input">Name</label>
          <input id="rename-input" autoFocus maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="inline" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !name.trim() || name.trim() === current}>
            {busy ? 'Saving…' : 'Save name'}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Rename and suspend / switch back on, for a brand or a vendor. */
export function useOrgActions({ kind, id, name, status, onChanged }: { kind: 'brand' | 'vendor'; id: number; name: string; status: OrgStatus; onChanged(): void }): {
  buttons: ReactNode;
  panel: ReactNode;
} {
  const toast = useToast();
  const action = useAction();
  const [dialog, setDialog] = useState<'rename' | 'suspend' | 'reactivate' | null>(null);
  const path = `/api/godmode/${kind === 'brand' ? 'brands' : 'vendors'}/${id}`;
  const label = kind === 'brand' ? 'brand' : 'printing vendor';

  function close() {
    setDialog(null);
    action.setError(null);
  }

  async function patch(body: { name?: string; status?: OrgStatus }, message: string) {
    const ok = await action.run(() => request('PATCH', path, { body }));
    if (ok === undefined) return;
    close();
    toast(message);
    onChanged();
  }

  const buttons = (
    <>
      <button type="button" className="btn" onClick={() => setDialog('rename')}>
        Rename
      </button>
      {status === 'suspended' ? (
        <button type="button" className="btn" onClick={() => setDialog('reactivate')}>
          Switch back on
        </button>
      ) : (
        <button type="button" className="btn danger" onClick={() => setDialog('suspend')}>
          Suspend
        </button>
      )}
    </>
  );

  const common = { busy: action.busy, error: action.error, onCancel: close };
  const panel = (
    <>
      {dialog === 'rename' ? <RenameDialog kind={label} current={name} busy={action.busy} error={action.error} onCancel={close} onSave={(n) => void patch({ name: n }, `Renamed to ${n}`)} /> : null}
      {dialog === 'suspend' ? (
        <ConfirmDialog {...common} danger title={`Suspend ${name}?`} confirmLabel={`Suspend ${label}`} onConfirm={() => void patch({ status: 'suspended' }, `${name} suspended`)}>
          <p>Everyone in {name} is signed out now and can't sign in until you switch it back on.</p>
          {kind === 'brand' ? (
            <p>Shoppers scanning this brand's labels are not affected. Nothing is deleted.</p>
          ) : (
            <p>It can't be offered new print jobs while suspended. Jobs it already has stay as they are. Nothing is deleted.</p>
          )}
        </ConfirmDialog>
      ) : null}
      {dialog === 'reactivate' ? (
        <ConfirmDialog {...common} title={`Switch ${name} back on?`} confirmLabel="Switch back on" onConfirm={() => void patch({ status: 'active' }, `${name} is active again`)}>
          <p>Its team can sign in again with their existing passwords.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
  return { buttons, panel };
}
