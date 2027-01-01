import { useState } from 'react';

/** Shows a new account's sign-in details once, so the admin can pass them on privately. */
export default function SecretCard({
  title,
  username,
  password,
  ifLost = 'reset the password',
  onDone,
}: {
  title: string;
  username: string;
  password: string;
  /** What the reader can do when the password gets lost: not everyone may reset it. */
  ifLost?: string;
  onDone(): void;
}) {
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const address = `${window.location.origin}/sign-in`;
  async function copy() {
    try {
      await navigator.clipboard.writeText(`Sign in at: ${address}\nUsername: ${username}\nTemporary password: ${password}`);
      setCopied('yes');
    } catch {
      setCopied('no');
    }
  }
  return (
    <section className="panel grid" style={{ gap: 10, borderColor: 'var(--warn)' }} aria-label={title}>
      <h3>{title}</h3>
      <p className="small">
        Share these privately. They'll choose their own password the first time they sign in. This password won't be shown again; if it gets lost, {ifLost}.
      </p>
      <dl className="kv">
        <dt>Sign in at</dt>
        <dd className="wrap-any">{address}</dd>
        <dt>Username</dt>
        <dd className="secret">{username}</dd>
        <dt>Temporary password</dt>
        <dd className="secret">{password}</dd>
      </dl>
      {copied === 'no' ? <p className="small muted">Copying isn't allowed here. Select the text and copy it instead.</p> : null}
      <div className="actions">
        <button type="button" className={copied ? 'btn' : 'btn primary'} onClick={() => void copy()}>
          {copied === 'yes' ? 'Copied' : 'Copy all'}
        </button>
        <button type="button" className={copied ? 'btn primary' : 'btn'} onClick={onDone}>
          Done
        </button>
      </div>
    </section>
  );
}
