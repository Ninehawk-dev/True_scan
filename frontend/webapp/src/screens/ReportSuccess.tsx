import { useLocation, useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { useDocumentTitle } from '../hooks/useDocumentTitle';

function readRef(state: unknown): string | undefined {
  return typeof state === 'object' && state !== null && 'ref' in state && typeof state.ref === 'string'
    ? state.ref
    : undefined;
}

export function ReportSuccess() {
  useDocumentTitle('Report sent');
  const location = useLocation();
  const navigate = useNavigate();
  const ref = readRef(location.state);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-5 px-[30px] text-center">
      <VerdictBadge tone="ok" size="md" label="Sent" />
      <div>
        <h1 className="text-[1.1rem] font-semibold">Report sent</h1>
        <p className="mt-1 text-[0.8rem] text-muted">
          {ref ? (
            <>
              Ref <span className="font-semibold text-ink">#{ref}</span> · keep this reference if you contact the brand.
            </>
          ) : (
            'Your report has been sent to the brand.'
          )}
        </p>
      </div>
      <Button onClick={() => navigate('/', { replace: true })}>Back to home</Button>
    </div>
  );
}
