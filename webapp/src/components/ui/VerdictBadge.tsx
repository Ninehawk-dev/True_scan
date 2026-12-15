import { Check, TriangleAlert } from 'lucide-react';
import { cx } from '../../lib/cx';

interface VerdictBadgeProps {
  tone: 'ok' | 'bad';
  /** Accessible name, e.g. "Genuine" or "Could not verify". */
  label: string;
  size?: 'md' | 'lg';
}

export function VerdictBadge({ tone, label, size = 'lg' }: VerdictBadgeProps) {
  const Icon = tone === 'ok' ? Check : TriangleAlert;
  return (
    <div
      role="img"
      aria-label={label}
      className={cx(
        'mx-auto grid place-items-center rounded-full',
        size === 'lg' ? 'h-[92px] w-[92px]' : 'h-20 w-20',
        tone === 'ok' ? 'bg-ok-bg text-ok' : 'bg-bad-bg text-bad',
      )}
    >
      <Icon size={size === 'lg' ? 44 : 38} strokeWidth={2.5} aria-hidden="true" />
    </div>
  );
}
