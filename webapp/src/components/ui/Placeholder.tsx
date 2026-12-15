import { cx } from '../../lib/cx';

interface PlaceholderProps {
  caption?: string;
  /** Accessible name; defaults to the caption. */
  label?: string;
  /** Hide from assistive tech when the slot adds nothing (e.g. list thumbnails). */
  decorative?: boolean;
  className?: string;
}

/** Dashed image slot for wireframe-fidelity screens. Size it with `className`. */
export function Placeholder({ caption = 'IMG', label, decorative = false, className }: PlaceholderProps) {
  return (
    <div
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : (label ?? caption)}
      aria-hidden={decorative || undefined}
      className={cx(
        'grid place-items-center rounded-[10px] border border-dashed border-line-strong bg-fill p-2 text-center text-[0.72rem] text-muted',
        className,
      )}
    >
      <span aria-hidden="true">{caption}</span>
    </div>
  );
}
