import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';

interface KeyValueRowProps {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'bad';
}

/** One spec row. Render inside a <dl>. */
export function KeyValueRow({ label, value, tone = 'default' }: KeyValueRowProps) {
  return (
    <div className="flex justify-between gap-3.5 border-b border-fill-2 py-2.5 text-[0.84rem] last:border-b-0">
      <dt className="text-muted">{label}</dt>
      <dd className={cx('text-right font-semibold', tone === 'bad' && 'text-bad-ink')}>{value}</dd>
    </div>
  );
}
