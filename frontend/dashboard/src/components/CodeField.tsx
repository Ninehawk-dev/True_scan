import { useEffect, useRef } from 'react';

/** A six-digit authenticator code. Digits only; phones offer the numeric keypad and one-time-code autofill. */
export default function CodeField({
  id,
  value,
  onChange,
  autoFocus,
  label = 'Code from your authenticator app',
}: {
  id: string;
  value: string;
  onChange(value: string): void;
  /** For a page that asks for nothing else: the cursor is already in the box. */
  autoFocus?: boolean;
  label?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (autoFocus) input.current?.focus();
  }, [autoFocus]);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={input}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={8}
        spellCheck={false}
        className="mono"
        value={value}
        // Pasted codes come with a space or a dash in the middle; only the six digits count.
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
        required
      />
    </div>
  );
}

export const CODE_READY = (value: string): boolean => value.length === 6;
