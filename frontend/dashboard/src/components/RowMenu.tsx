import { MoreHorizontal } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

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
    <div className="row-menu" ref={box} onKeyDown={(e) => e.key === 'Escape' && setAt(null)} onClick={(e) => e.stopPropagation()}>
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
                setAt(null);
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
