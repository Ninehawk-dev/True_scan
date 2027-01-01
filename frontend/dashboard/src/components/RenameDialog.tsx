import { useState, type FormEvent } from 'react';
import Dialog from './Dialog';
import Field, { FormError } from './Field';

/** Give something a new name: brands, vendors and artwork all use this one. */
export default function RenameDialog({ what, current, busy, error, onSave, onCancel }: { what: string; current: string; busy: boolean; error: string | null; onSave(name: string): void; onCancel(): void }) {
  const [name, setName] = useState(current);
  const changed = Boolean(name.trim()) && name.trim() !== current;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (changed && !busy) onSave(name.trim());
  }

  return (
    <Dialog
      title={`Rename this ${what}`}
      busy={busy}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !changed}>
            {busy ? 'Saving…' : 'Save name'}
          </button>
        </>
      }
    >
      <Field id="rename-input" label="Name">
        <input maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <FormError message={error} />
    </Dialog>
  );
}
