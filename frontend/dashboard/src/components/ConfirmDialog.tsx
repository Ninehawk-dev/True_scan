import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';

export interface ConfirmDialogProps {
  title: string;
  children?: ReactNode;
  confirmLabel: string;
  /** Red button, for things that can't be undone. */
  danger?: boolean;
  /** The person must type this exactly before the button works (used to delete things). */
  typeToConfirm?: string;
  /** Ask for a short reason; passed to onConfirm. `required` blocks an empty one. */
  reason?: { label: string; required?: boolean; hint?: string };
  busy?: boolean;
  error?: string | null;
  onConfirm(reason: string): void;
  onCancel(): void;
}

/** Replaces window.confirm / window.prompt: says what will happen, and for risky actions asks for more than a click. */
export default function ConfirmDialog({ title, children, confirmLabel, danger, typeToConfirm, reason, busy, error, onConfirm, onCancel }: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  const first = useRef<HTMLInputElement | HTMLTextAreaElement | HTMLButtonElement | null>(null);
  const id = useId();

  useEffect(() => {
    first.current?.focus();
  }, []);

  const typedOk = !typeToConfirm || typed.trim() === typeToConfirm;
  const reasonOk = !reason?.required || why.trim().length > 0;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !typedOk || !reasonOk) return;
    onConfirm(why.trim());
  }

  return (
    <div className="scrim" role="presentation" onKeyDown={(e) => e.key === 'Escape' && !busy && onCancel()}>
      <form className="panel dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} noValidate>
        <h3 id={`${id}-title`}>{title}</h3>
        {children ? <div className="small" style={{ display: 'grid', gap: 8 }}>{children}</div> : null}
        {reason ? (
          <div className="field">
            <label htmlFor={`${id}-reason`}>{reason.label}</label>
            <textarea
              id={`${id}-reason`}
              ref={(el) => {
                if (!typeToConfirm) first.current = el;
              }}
              rows={3}
              maxLength={500}
              value={why}
              onChange={(e) => setWhy(e.target.value)}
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
              ref={(el) => {
                first.current = el;
              }}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        ) : null}
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="inline" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button
            type="submit"
            className={`btn ${danger ? 'danger' : 'primary'}`}
            ref={(el) => {
              if (!typeToConfirm && !reason) first.current = el;
            }}
            disabled={busy || !typedOk || !reasonOk}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </form>
    </div>
  );
}
