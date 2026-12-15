import type { Ref } from 'react';

/** A six-digit authenticator code. Digits only; phones offer the numeric keypad and one-time-code autofill. */
export default function CodeField({
  id,
  value,
  onChange,
  inputRef,
  label = 'Code from your authenticator app',
}: {
  id: string;
  value: string;
  onChange(value: string): void;
  inputRef?: Ref<HTMLInputElement>;
  label?: string;
}) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        ref={inputRef}
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={8}
        spellCheck={false}
        className="mono"
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        required
      />
    </div>
  );
}

export const CODE_READY = (value: string): boolean => value.length === 6;
