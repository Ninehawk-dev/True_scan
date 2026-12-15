import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Check, ScanLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { verdictLabel } from '../lib/format';

export type Tone = 'ok' | 'bad' | 'warn' | 'neutral';

export function Chip({ tone, children }: { tone: Tone; children: ReactNode }) {
  return <span className={`chip ${tone}`}>{children}</span>;
}

export function VerdictChip({ verdict }: { verdict: string | null | undefined }) {
  return <Chip tone={verdict === 'AUTHENTIC' ? 'ok' : 'bad'}>{verdictLabel(verdict)}</Chip>;
}

export function PageHead({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h2>{title}</h2>
        {description ? <p>{description}</p> : null}
      </div>
      {actions ? <div className="actions">{actions}</div> : null}
    </div>
  );
}

/** The top of a record page: where you came from, what this is, its state, and what you can do to it. */
export function DetailHeader({
  back,
  backTo,
  title,
  status,
  meta,
  actions,
}: {
  back: string;
  backTo: string;
  title: string;
  status?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="detail-head">
      <Link className="text-link back" to={backTo}>
        <ArrowLeft size={14} /> {back}
      </Link>
      <div className="page-head">
        <div>
          <h2>
            {title} {status}
          </h2>
          {meta ? <p>{meta}</p> : null}
        </div>
        {actions ? <div className="actions">{actions}</div> : null}
      </div>
    </div>
  );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
  return (
    <p className="loading" role="status">
      {label}
    </p>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice error" role="alert">
      {message}{' '}
      {onRetry ? (
        <button type="button" className="link-btn" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function RegMark() {
  return <BrandMark />;
}

export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <ScanLine size={19} strokeWidth={2.2} />
      <span className="bm-check">
        <Check size={9} strokeWidth={3.5} />
      </span>
    </span>
  );
}

export function NoAccess({ what }: { what: string }) {
  return (
    <div className="panel">
      <h3>No access to {what}</h3>
      <p className="small muted" style={{ marginTop: 6 }}>
        Your brand admin hasn't given your account access to this. Ask them to update your access in Team &amp; access.
      </p>
    </div>
  );
}

const ToastContext = createContext<(message: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback((text: string) => {
    setMessage(text);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 4500);
  }, []);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div role="status" aria-live="polite">
        {message ? <div className="toast">{message}</div> : null}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (message: string) => void {
  return useContext(ToastContext);
}
