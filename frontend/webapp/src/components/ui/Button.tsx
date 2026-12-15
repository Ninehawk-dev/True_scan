import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from '../../lib/cx';

export type ButtonVariant = 'primary' | 'ghost' | 'ok' | 'bad';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  fullWidth?: boolean;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary: 'bg-brass text-brass-ink hover:brightness-95',
  ghost: 'border-[1.5px] border-line-strong bg-panel text-ink hover:border-ink',
  ok: 'bg-ok text-shade hover:brightness-95',
  bad: 'bg-bad-solid text-white hover:brightness-95',
};

export function Button({
  variant = 'primary',
  fullWidth = true,
  type = 'button',
  className,
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-[0.95rem] font-semibold transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        fullWidth && 'w-full',
        VARIANT_CLASSES[variant],
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  );
}
