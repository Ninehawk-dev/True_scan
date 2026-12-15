import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { RegMark } from '../components/ui';
import { errorText, request } from '../lib/api';
import { useSession } from '../lib/session';

export default function ChangePassword() {
  const { account, refresh, signOut } = useSession();
  const navigate = useNavigate();
  const forced = Boolean(account?.must_change_password);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem =
    next.length > 0 && next.length < 10
      ? 'Use at least 10 characters.'
      : confirm.length > 0 && confirm !== next
        ? "The two new passwords don't match."
        : next.length > 0 && next === current
          ? 'Choose a password different from the current one.'
          : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem || !current || !next || next !== confirm) return;
    setBusy(true);
    setError(null);
    try {
      await request('POST', '/api/auth/password', { body: { current_password: current, new_password: next } });
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  if (account?.role === 'godmode') {
    return (
      <div className="center-page">
        <div className="signin panel" style={{ padding: 24 }}>
          <h2>Godmode password</h2>
          <p className="small muted">
            The Godmode password is not changed here. It is set on the server (the GODMODE_PASSWORD_HASH setting). Make a new hash with
            scripts/hash_password.py, update that setting, and restart the engine.
          </p>
          <Link className="btn" to="/">
            Back to the dashboard
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="center-page">
      <form className="signin panel" onSubmit={submit} noValidate style={{ padding: 24 }}>
        <div className="mark">
          <RegMark />
          <h1>TrueScan</h1>
        </div>
        <div>
          <h2>{forced ? 'Choose your own password' : 'Change password'}</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            {forced
              ? 'Your account was set up with a temporary password. Replace it before using the dashboard.'
              : 'Signing in elsewhere keeps working until those sessions expire.'}
          </p>
        </div>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="pw-current">{forced ? 'Temporary password' : 'Current password'}</label>
          <input id="pw-current" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="pw-new">New password</label>
          <input id="pw-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} aria-describedby="pw-hint" />
          <span id="pw-hint" className="hint">
            At least 10 characters.
          </span>
        </div>
        <div className="field">
          <label htmlFor="pw-confirm">Repeat new password</label>
          <input id="pw-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
        {problem ? <p className="small" style={{ color: 'var(--bad)' }}>{problem}</p> : null}
        <button type="submit" className="btn primary block" disabled={busy || Boolean(problem) || !current || !next || next !== confirm}>
          {busy ? 'Saving…' : 'Save password'}
        </button>
        {forced ? (
          <button
            type="button"
            className="link-btn"
            onClick={async () => {
              await signOut();
              navigate('/sign-in', { replace: true });
            }}
          >
            Sign out instead
          </button>
        ) : (
          <Link to="/">Back to the dashboard</Link>
        )}
      </form>
    </div>
  );
}
