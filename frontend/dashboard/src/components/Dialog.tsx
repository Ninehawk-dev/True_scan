import { useEffect, useId, useRef, type FormEvent, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not(:disabled), textarea:not(:disabled), select:not(:disabled)';

export interface DialogProps {
  title: string;
  children?: ReactNode;
  /** The buttons, in a row at the bottom right. */
  actions?: ReactNode;
  /** While something is being saved, Escape doesn't close it. */
  busy?: boolean;
  onClose(): void;
  onSubmit(event: FormEvent): void;
}

/**
 * Every pop-up that asks for something. Keeps the keyboard inside while it is open, and gives the
 * cursor back to where it was when it closes. The first thing to get the cursor is whatever is marked
 * `data-autofocus`, then the first field.
 */
export default function Dialog({ title, children, actions, busy, onClose, onSubmit }: DialogProps) {
  const id = useId();
  const box = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const el = box.current;
    const first = el?.querySelector<HTMLElement>('[data-autofocus]') ?? el?.querySelector<HTMLElement>(FIELD) ?? el?.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    return () => {
      if (before?.isConnected) before.focus();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    event.stopPropagation();
    if (event.key === 'Escape' && !busy) onClose();
    if (event.key !== 'Tab') return;
    const items = [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function submit(event: FormEvent) {
    event.stopPropagation();
    onSubmit(event);
  }

  return createPortal(
    // React passes events up through portals. Stopping them here keeps a table row under the pop-up from
    // opening, and a form the pop-up was opened from from being sent as well.
    <div className="scrim" role="presentation" onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}>
      <form ref={box} className="panel dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} onSubmit={submit} noValidate>
        <h3 id={`${id}-title`}>{title}</h3>
        {children}
        {actions ? (
          <div className="inline" style={{ justifyContent: 'flex-end' }}>
            {actions}
          </div>
        ) : null}
      </form>
    </div>,
    document.body,
  );
}
