import { useState } from 'react';

/** Shows a new account's sign-in details once, so the admin can pass them on privately. */
export default function SecretCard({ title, username, password, onDone }: { title: string; username: string; password: string; onDone(): void }) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  async function copy() {
    try {
      await navigator.clipboard.writeText(`Username: ${username}\nTemporary password: ${password}`);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }
  return (
    <section className="panel grid" style={{ gap: 10, borderColor: 'var(--warn)' }} aria-label={title}>
      <h3>{title}</h3>
      <p className="small">
        Share these privately. They'll choose their own password the first time they sign in. This password won't be shown again.
      </p>
      <dl className="kv">
        <dt>Username</dt>
        <dd className="secret">{username}</dd>
        <dt>Temporary password</dt>
        <dd className="secret">{password}</dd>
      </dl>
      {copied === 'no' ? <p className="small muted">Copying isn't allowed here. Select the text and copy it instead.</p> : null}
      <div className="actions">
        <button type="button" className="btn" onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy both'}
        </button>
        <button type="button" className="btn primary" onClick={onDone}>
          Done
        </button>
      </div>
    </section>
  );
}
