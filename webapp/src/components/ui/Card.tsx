import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface CardProps extends HTMLAttributes<HTMLDivElement> {
  /** `bad` is the alert treatment (spec §7, Result — Alert). */
  tone?: 'default' | 'bad';
  children: ReactNode;
}

export function Card({ tone = 'default', className, children, ...rest }: CardProps) {
  return (
    <div
      className={cx(
        'rounded-xl border p-3.5',
        tone === 'bad' ? 'border-bad bg-bad-bg' : 'border-line bg-panel',
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}
