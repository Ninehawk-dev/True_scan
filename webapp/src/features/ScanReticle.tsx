import type { ReactNode } from 'react';
import { cx } from '../lib/cx';

interface ScanReticleProps {
  tone?: 'light' | 'dark';
  /** Animated sweep line; hidden in favour of a static line under reduced motion. */
  sweep?: boolean;
  className?: string;
  children?: ReactNode;
}

const CORNER = 'absolute h-[22%] max-h-[30px] w-[22%] max-w-[30px] border-[3px]';

/** Corner-framed scan target. Decorative: hidden from assistive tech. */
export function ScanReticle({ tone = 'light', sweep = false, className, children }: ScanReticleProps) {
  const color = tone === 'light' ? 'border-white' : 'border-ink';
  return (
    <div aria-hidden="true" className={cx('relative', className)}>
      <span className={cx(CORNER, color, 'left-0 top-0 rounded-tl-md border-b-0 border-r-0')} />
      <span className={cx(CORNER, color, 'right-0 top-0 rounded-tr-md border-b-0 border-l-0')} />
      <span className={cx(CORNER, color, 'bottom-0 left-0 rounded-bl-md border-r-0 border-t-0')} />
      <span className={cx(CORNER, color, 'bottom-0 right-0 rounded-br-md border-l-0 border-t-0')} />
      {sweep && (
        <span className="absolute inset-x-2 top-1/2 h-0.5 bg-gradient-to-r from-transparent via-white to-transparent motion-safe:animate-sweep" />
      )}
      {children}
    </div>
  );
}
