import { MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface MenuItem {
  label: string;
  onSelect(): void;
  danger?: boolean;
  disabled?: boolean;
  /** Why it is disabled; shown as a tooltip. */
  note?: string;
}

const MENU_WIDTH = 220;

/** A "⋯" button that opens a short list of actions for one row. */
export default function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const open = at !== null;

  // With the keyboard: the list takes the cursor when it opens, and the arrows move through it.
  useEffect(() => {
    if (open) box.current?.querySelector<HTMLElement>('.menu button:not(:disabled)')?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setAt(null);
    };
    const close = () => setAt(null);
    document.addEventListener('mousedown', away);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  /** Back to the "⋯" button, so the keyboard carries on from the row it was on. */
  function close() {
    setAt(null);
    box.current?.querySelector<HTMLElement>('button')?.focus();
  }

  function onKeyDown(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      close();
      return;
    }
    const move = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!move) return;
    event.preventDefault();
    const rows = Array.from(box.current?.querySelectorAll<HTMLElement>('.menu button:not(:disabled)') ?? []);
    rows[(rows.indexOf(document.activeElement as HTMLElement) + move + rows.length) % rows.length]?.focus();
  }

  function toggle(button: HTMLButtonElement) {
    if (open) return setAt(null);
    const r = button.getBoundingClientRect();
    // Fixed position, so a table's scroll box can't clip it; flip upward near the bottom of the window.
    const height = items.length * 36 + 12;
    const top = r.bottom + height > window.innerHeight ? Math.max(8, r.top - height - 4) : r.bottom + 4;
    setAt({ top, left: Math.max(8, Math.min(r.right - MENU_WIDTH, window.innerWidth - MENU_WIDTH - 8)) });
  }

  if (items.length === 0) return null;
  return (
    <div className="row-menu" ref={box} onKeyDown={onKeyDown} onClick={(e) => e.stopPropagation()}>
      <button type="button" className="btn small icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={(e) => toggle(e.currentTarget)}>
        <MoreHorizontal size={16} />
      </button>
      {at ? (
        <div className="menu" role="menu" style={{ top: at.top, left: at.left, width: MENU_WIDTH }}>
          {items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              className={item.danger ? 'danger' : undefined}
              disabled={item.disabled}
              title={item.note}
              onClick={() => {
                // The cursor goes back to the row first, so a pop-up opened from here returns it there when it closes.
                close();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
