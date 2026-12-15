import { cx } from '../../lib/cx';

/** The wireframe's placeholder mark. Real branding is out of scope (spec: don't invent it). */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx('relative inline-block h-[22px] w-[22px] flex-none rounded-[6px] border-2 border-ink', className)}
    >
      <span className="absolute inset-[3px] rounded-[2px] border-2 border-ink" />
    </span>
  );
}
