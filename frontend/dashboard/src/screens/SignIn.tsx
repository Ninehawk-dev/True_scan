import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import CodeField, { CODE_READY } from '../components/CodeField';
import ThemeSwitch from '../components/ThemeSwitch';
import { RegMark } from '../components/ui';
import { errorText } from '../lib/api';
import { useSession } from '../lib/session';

export default function SignIn() {
  const { status, account, signIn, verifyMfa } = useSession();
  const location = useLocation();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set once the password was right and this role also needs a code from its authenticator app.
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [code, setCode] = useState('');

  if (status === 'signed-in' && account) return <Navigate to="/" replace />;

  function done() {
    const from = (location.state as { from?: string } | null)?.from;
    navigate(from && from !== '/sign-in' ? from : '/', { replace: true });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    setError(null);
    try {
      const result = await signIn(username.trim(), password, keep);
      if (result.kind === 'mfa') {
        setMfaToken(result.mfaToken);
        setPassword('');
      } else {
        done();
      }
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(event: FormEvent) {
    event.preventDefault();
    if (!mfaToken || !CODE_READY(code)) return;
    setBusy(true);
    setError(null);
    try {
      await verifyMfa(mfaToken, code, keep);
      done();
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  if (mfaToken) {
    return (
      <div className="center-page">
        <form className="signin panel" onSubmit={submitCode} noValidate style={{ padding: 24 }}>
          <div className="mark">
            <RegMark />
            <h1>TrueScan</h1>
          </div>
          <div>
            <h2>Enter your code</h2>
            <p className="muted small" style={{ marginTop: 4 }}>
              Open your authenticator app and type the 6-digit code for TrueScan.
            </p>
          </div>
          {error ? (
            <div className="notice error" role="alert">
              {error}
            </div>
          ) : null}
          <CodeField id="signin-code" value={code} onChange={setCode} />
          <button type="submit" className="btn primary block" disabled={busy || !CODE_READY(code)}>
            {busy ? 'Checking…' : 'Sign in'}
          </button>
          <button
            type="button"
            className="link-btn"
            onClick={() => {
              setMfaToken(null);
              setCode('');
              setError(null);
            }}
          >
            Start again
          </button>
          <p className="small muted">Lost your phone? Ask a platform admin to reset your authenticator.</p>
        </form>
      </div>
    );
  }

  return (
    <div className="center-page">
      <div className="theme-corner">
        <ThemeSwitch />
      </div>
      <form className="signin panel" onSubmit={submit} noValidate style={{ padding: 24 }}>
        <div className="mark">
          <RegMark />
          <h1>TrueScan</h1>
        </div>
        <div>
          <h2>Sign in</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            Brand teams, printing vendors and Godmode all sign in here. Each account sees only what its role allows.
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
        <p className="small muted">Forgot your password? Ask your brand or vendor admin to reset it.</p>
      </form>
    </div>
  );
}
