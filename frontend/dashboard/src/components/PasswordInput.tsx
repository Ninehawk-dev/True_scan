import { useState } from 'react';

/** A password box that can be read back: a temporary password of 16 letters is easy to mistype blind. */
export default function PasswordInput({
  value,
  onChange,
  autoComplete,
  autoFocus,
  ...labelled
}: {
  value: string;
  onChange(value: string): void;
  autoComplete: 'current-password' | 'new-password';
  autoFocus?: boolean;
  id?: string;
  'aria-invalid'?: boolean;
  'aria-describedby'?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      <input {...labelled} type={shown ? 'text' : 'password'} autoComplete={autoComplete} autoFocus={autoFocus} autoCapitalize="none" spellCheck={false} value={value} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="btn small" aria-pressed={shown} onClick={() => setShown(!shown)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </div>
  );
}
