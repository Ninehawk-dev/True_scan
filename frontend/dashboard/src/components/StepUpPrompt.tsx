import { useEffect, useRef, useState, type FormEvent } from 'react';
import { errorText, request, setStepUpHandler } from '../lib/api';
import CodeField, { CODE_READY } from './CodeField';
import Dialog from './Dialog';

/**
 * Asks for a fresh authenticator code when the engine says an action needs one
 * (`step_up_required`), then lets the original request go through. Mounted once, near the top.
 */
export default function StepUpPrompt() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = useRef<((ok: boolean) => void) | null>(null);

  useEffect(() => {
    setStepUpHandler(
      () =>
        new Promise<boolean>((resolve) => {
          waiting.current?.(false);
          waiting.current = resolve;
          setCode('');
          setError(null);
          setOpen(true);
        }),
    );
    return () => {
      setStepUpHandler(null);
      waiting.current?.(false);
      waiting.current = null;
    };
  }, []);

  function finish(ok: boolean) {
    setOpen(false);
    waiting.current?.(ok);
    waiting.current = null;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !CODE_READY(code)) return;
    setBusy(true);
    setError(null);
    try {
      await request('POST', '/api/auth/mfa/stepup', { body: { code } });
      finish(true);
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;
  return (
    <Dialog
      title="Confirm it's you"
      busy={busy}
      onClose={() => finish(false)}
      onSubmit={submit}
      actions={
        <>
          <button type="button" className="btn" onClick={() => finish(false)}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={busy || !CODE_READY(code)}>
            {busy ? 'Checking…' : 'Confirm'}
          </button>
        </>
      }
    >
      <p className="small muted">This action needs a fresh code. Open your authenticator app and enter the 6-digit code for TrueScan.</p>
      {error ? (
        <div className="notice error" role="alert">
          {error}
        </div>
      ) : null}
      <CodeField id="stepup-code" value={code} onChange={setCode} />
    </Dialog>
  );
}
