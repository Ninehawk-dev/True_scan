import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Field, { FormError, showFirstProblem } from '../components/Field';
import PasswordInput from '../components/PasswordInput';
import { RegMark, useToast } from '../components/ui';
import { errorText, request } from '../lib/api';
import { useSession } from '../lib/session';

export default function ChangePassword() {
  const { account, refresh, signOut } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const forced = Boolean(account?.must_change_password);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problems = {
    current: current ? null : `Type your ${forced ? 'temporary' : 'current'} password.`,
    next: next.length < 10 ? 'Use at least 10 characters.' : next === current ? 'Choose a password different from the current one.' : null,
    confirm: confirm === next ? null : "The two new passwords don't match.",
  };

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setTried(true);
    if (problems.current || problems.next || problems.confirm) return showFirstProblem(event.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await request('POST', '/api/auth/password', { body: { current_password: current, new_password: next } });
      await refresh();
      toast('Your password was changed');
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
              : 'It is used from your next sign-in.'}
          </p>
        </div>
        <FormError message={error} />
        <Field id="pw-current" label={forced ? 'Temporary password' : 'Current password'} error={tried && problems.current}>
          <PasswordInput autoFocus autoComplete="current-password" value={current} onChange={setCurrent} />
        </Field>
        <Field id="pw-new" label="New password" hint="At least 10 characters." error={tried && problems.next}>
          <PasswordInput autoComplete="new-password" value={next} onChange={setNext} />
        </Field>
        <Field id="pw-confirm" label="Repeat new password" error={tried && problems.confirm}>
          <PasswordInput autoComplete="new-password" value={confirm} onChange={setConfirm} />
        </Field>
        <button type="submit" className="btn primary block" disabled={busy}>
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
