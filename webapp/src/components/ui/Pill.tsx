import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface PillProps {
  tone: 'ok' | 'bad' | 'neutral';
  /** Accessible name when the visible content is only a symbol. */
  label?: string;
  children: ReactNode;
}

export function Pill({ tone, label, children }: PillProps) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      className={cx(
        'inline-flex flex-none items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.72rem] font-semibold',
        tone === 'ok' && 'bg-ok-bg text-ok-ink',
        tone === 'bad' && 'bg-bad-bg text-bad-ink',
        tone === 'neutral' && 'bg-fill-2 text-ink',
      )}
    >
      {children}
    </span>
  );
}
