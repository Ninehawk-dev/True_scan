import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy } from 'lucide-react';
import CodeField, { CODE_READY } from '../components/CodeField';
import { FormError } from '../components/Field';
import QrPicture from '../components/QrPicture';
import { ErrorNote, Loading, RegMark, useToast } from '../components/ui';
import { errorText, request } from '../lib/api';
import { useLoad } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { MfaEnrolment } from '../lib/types';

/** Space the secret in fours so it is easy to read out and type into an authenticator app. */
function grouped(secret: string): string {
  return secret.replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
}

/** The setup key, for a phone that can't scan the picture: to copy, or to open on the phone itself. */
function SetupKey({ enrolment }: { enrolment: MfaEnrolment }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(enrolment.secret);
      setCopied(true);
    } catch {
      toast("Copying isn't allowed here. Select the key and copy it instead.");
    }
  }

  return (
    <div className="field">
      <span className="label">{enrolment.qr ? "Can't scan it? Type this key instead" : 'Setup key'}</span>
      <div className="secret" aria-label="Setup key">
        {grouped(enrolment.secret)}
      </div>
      <div className="actions">
        <button type="button" className="btn small" onClick={() => void copy()}>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />} {copied ? 'Copied' : 'Copy the key'}
        </button>
        <a className="btn small" href={enrolment.otpauth_uri}>
          Open in my authenticator app
        </a>
      </div>
    </div>
  );
}

/**
 * First sign-in for an admin role: link an authenticator app, prove it with one code, and the
 * account is protected from then on. Until this is done the engine only answers these two calls.
 */
export default function MfaSetup() {
  const { account, refresh, signOut } = useSession();
  const navigate = useNavigate();
  const toast = useToast();
  const enrolment = useLoad((signal) => request<MfaEnrolment>('POST', '/api/auth/mfa/enrol', { signal }), []);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !CODE_READY(code)) return;
    setBusy(true);
    setError(null);
    try {
      await request('POST', '/api/auth/mfa/confirm', { body: { code } });
      await refresh();
      toast('Your authenticator is set up');
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  const key = enrolment.data;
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
            {account?.name || account?.username}, as an admin you sign in with your password and a code from your phone. You set this up once.
          </p>
        </div>
        <ol className="small" style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6 }}>
          <li>Install an authenticator app on your phone, if you don't have one.</li>
          <li>{key?.qr ? 'In the app, choose to add an account and scan this picture.' : 'In the app, add an account with the key below.'}</li>
          <li>Type the 6-digit code it shows.</li>
        </ol>
        {enrolment.error ? <ErrorNote message={enrolment.error} onRetry={enrolment.reload} /> : null}
        {enrolment.loading && !key ? <Loading label="Preparing your key…" /> : null}
        {key ? (
          <>
            {key.qr ? <QrPicture rows={key.qr} label="Setup picture for your authenticator app" /> : null}
            <SetupKey enrolment={key} />
            <FormError message={error} />
            <CodeField id="mfa-code" value={code} onChange={setCode} />
            <button type="submit" className="btn primary block" disabled={busy || !CODE_READY(code)}>
              {busy ? 'Checking…' : 'Turn on'}
            </button>
          </>
        ) : null}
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
