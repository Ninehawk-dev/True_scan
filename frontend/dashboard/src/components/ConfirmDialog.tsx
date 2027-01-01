import { useId, useState, type FormEvent, type ReactNode } from 'react';
import Dialog from './Dialog';

export interface ConfirmDialogProps {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** What the button says while it works, such as "Blocking…". */
  busyLabel?: string;
  /** Red button, for things that can't be undone. */
  danger?: boolean;
  /** Can't be undone, but nothing bad either: the button stays blue and the cursor still starts on Cancel. */
  careful?: boolean;
  /** The person must type this exactly before the button works (used to delete things). */
  typeToConfirm?: string;
  /** Ask for a short reason; passed to onConfirm. `required` blocks an empty one. */
  reason?: { label: string; required?: boolean; hint?: string; maxLength?: number };
  busy?: boolean;
  error?: string | null;
  onConfirm(reason: string): void;
  onCancel(): void;
}

/** Replaces window.confirm / window.prompt: says what will happen, and for risky actions asks for more than a click. */
export default function ConfirmDialog({
  title,
  children,
  confirmLabel,
  cancelLabel = 'Cancel',
  busyLabel = 'Working…',
  danger,
  careful,
  typeToConfirm,
  reason,
  busy,
  error,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  const id = useId();

  const typedOk = !typeToConfirm || typed.trim() === typeToConfirm;
  const reasonOk = !reason?.required || why.trim().length > 0;
  // With nothing to type, the cursor waits on the safe button when the other one can't be undone.
  const nothingToType = !typeToConfirm && !reason;
  const startOnCancel = nothingToType && Boolean(danger || careful);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !typedOk || !reasonOk) return;
    onConfirm(why.trim());
  }

  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <>
          <button type="button" className="btn" onClick={onCancel} disabled={busy} data-autofocus={startOnCancel || undefined}>
            {cancelLabel}
          </button>
          <button
            type="submit"
            className={`btn ${danger ? 'danger' : 'primary'}`}
            disabled={busy || !typedOk || !reasonOk}
            data-autofocus={(nothingToType && !startOnCancel) || undefined}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </>
      }
    >
      {children ? <div className="small" style={{ display: 'grid', gap: 8 }}>{children}</div> : null}
      {reason ? (
        <div className="field">
          <label htmlFor={`${id}-reason`}>{reason.label}</label>
          <textarea
            id={`${id}-reason`}
            rows={3}
            maxLength={reason.maxLength ?? 500}
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            data-autofocus={!typeToConfirm || undefined}
          />
          {reason.hint ? <span className="hint">{reason.hint}</span> : null}
        </div>
      ) : null}
      {typeToConfirm ? (
        <div className="field">
          <label htmlFor={`${id}-type`}>
            Type <b className="mono">{typeToConfirm}</b> to confirm
          </label>
          <input
            id={`${id}-type`}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            data-autofocus
          />
        </div>
      ) : null}
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : null}
    </Dialog>
  );
}
