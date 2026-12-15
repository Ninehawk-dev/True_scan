import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface ChipProps {
  selected?: boolean;
  onClick?: () => void;
  children: ReactNode;
}

export function Chip({ selected = false, onClick, children }: ChipProps) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={cx(
        'rounded-full border px-3.5 py-2 text-[0.78rem]',
        selected ? 'border-ink bg-brass text-brass-ink' : 'border-line-strong bg-panel text-ink hover:border-ink',
      )}
    >
      {children}
    </button>
  );
}
