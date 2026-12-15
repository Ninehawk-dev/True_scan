import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { RegMark } from '../components/ui';
import { errorText } from '../lib/api';
import { useSession } from '../lib/session';

export default function SignIn() {
  const { status, account, signIn } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (status === 'signed-in' && account) return <Navigate to="/" replace />;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      await signIn(username.trim(), password, keep);
      const from = (location.state as { from?: string } | null)?.from;
      navigate(from && from !== '/sign-in' ? from : '/', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="center-page">
      <form className="signin panel" onSubmit={submit} noValidate style={{ padding: 24 }}>
        <div className="mark">
          <RegMark />
          <h1>TrueScan</h1>
        </div>
        <div>
          <h2>Sign in</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            Brand teams, printing partners and Godmode all sign in here. Each account sees only what its role allows.
          </p>
        </div>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        <div className="field">
          <label htmlFor="signin-user">Username</label>
          <input
            id="signin-user"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
        </div>
        <div className="field">
          <label htmlFor="signin-pass">Password</label>
          <input
            id="signin-pass"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        <label className="check" htmlFor="signin-keep">
          <input id="signin-keep" type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          Keep me signed in on this device
        </label>
        <button type="submit" className="btn primary block" disabled={busy || !username.trim() || !password}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        {busy ? (
          <p className="small muted" role="status">
            The first sign-in after a quiet period can take up to a minute while the engine wakes up.
          </p>
        ) : null}
        <p className="small muted">Forgot your password? Ask your brand admin to reset it.</p>
      </form>
    </div>
  );
}
