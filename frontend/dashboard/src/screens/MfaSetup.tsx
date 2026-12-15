import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import CodeField, { CODE_READY } from '../components/CodeField';
import { RegMark } from '../components/ui';
import { errorText, request } from '../lib/api';
import { useSession } from '../lib/session';
import type { MfaEnrolment } from '../lib/types';

/** Space the secret in fours so it is easy to read out and type into an authenticator app. */
function grouped(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/**
 * First sign-in for an admin role: link an authenticator app, prove it with one code, and the
 * account is protected from then on. Until this is done the engine only answers these two calls.
 */
export default function MfaSetup() {
  const { account, refresh, signOut } = useSession();
  const navigate = useNavigate();
  const [enrolment, setEnrolment] = useState<MfaEnrolment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    request<MfaEnrolment>('POST', '/api/auth/mfa/enrol')
      .then((result) => live && setEnrolment(result))
      .catch((err: unknown) => live && setError(errorText(err)));
    return () => {
      live = false;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!CODE_READY(code)) return;
    setBusy(true);
    setError(null);
    try {
      await request('POST', '/api/auth/mfa/confirm', { body: { code } });
      await refresh();
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setCode('');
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
          <h2>Set up your authenticator</h2>
          <p className="muted small" style={{ marginTop: 4 }}>
            {account?.name || account?.username}, your role can create print jobs and see label accounts, so it needs a second step at sign-in.
          </p>
        </div>
        <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
          <li>Install an authenticator app on your phone (any app that supports time-based codes).</li>
          <li>Add a new account in it using the key below, or open the link on your phone.</li>
          <li>Type the 6-digit code it shows.</li>
        </ol>
        {error ? (
          <div className="notice error" role="alert">
            {error}
          </div>
        ) : null}
        {enrolment ? (
          <>
            <div className="field">
              <span className="label">Setup key</span>
              <div className="secret" aria-label="Setup key">
                {grouped(enrolment.secret)}
              </div>
              <a className="small" href={enrolment.otpauth_uri}>
                Open in my authenticator app
              </a>
            </div>
            <CodeField id="mfa-code" value={code} onChange={setCode} />
            <button type="submit" className="btn primary block" disabled={busy || !CODE_READY(code)}>
              {busy ? 'Checking…' : 'Turn on'}
            </button>
          </>
        ) : error ? null : (
          <p className="loading" role="status">
            Preparing your key…
          </p>
        )}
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
      </form>
    </div>
  );
}
