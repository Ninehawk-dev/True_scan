import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

interface SentReport {
  ref?: string;
  toBrand: boolean;
  /** Photos that were added but did not arrive. */
  lost: number;
}

function readSent(state: unknown): SentReport {
  const sent = (typeof state === 'object' && state !== null ? state : {}) as Record<string, unknown>;
  return {
    ref: typeof sent.ref === 'string' ? sent.ref : undefined,
    toBrand: sent.toBrand === true,
    lost: typeof sent.lost === 'number' ? sent.lost : 0,
  };
}

export function ReportSuccess() {
  useDocumentTitle('Report sent');
  const location = useLocation();
  const navigate = useNavigate();
  const { ref, toBrand, lost } = readSent(location.state);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-[30px] text-center">
      <VerdictBadge tone="ok" size="md" label="Sent" />
      <div>
        <h1 className="text-[1.1rem] font-semibold">Report sent</h1>
        <p className="mt-1 text-[0.8rem] text-muted">
          {toBrand ? 'The brand will read it.' : 'The TrueScan team will read it.'}
        </p>
        {ref && (
          <p className="mt-2 text-[0.8rem] text-muted">
            Your report number is <span className="font-semibold text-ink">{ref}</span>. Keep it in case you need to ask about it.
          </p>
        )}
        {lost > 0 && (
          <p role="status" className="mt-2 text-[0.8rem] text-ink">
            {lost === 1 ? 'One photo could not be added.' : `${lost} photos could not be added.`} The rest of your report arrived.
          </p>
        )}
      </div>
      <Button onClick={() => navigate('/', { replace: true })}>Back to home</Button>
    </div>
  );
}
