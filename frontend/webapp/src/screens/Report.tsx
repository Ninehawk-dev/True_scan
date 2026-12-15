import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { TopBar } from '../components/ui/TopBar';
import { ReportForm } from '../features/ReportForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useVerificationService } from '../hooks/useVerificationService';
import { normalizeCode } from '../lib/code';
import type { ReportInput } from '../lib/types';

export function Report() {
  useDocumentTitle('Report a fake');
  const [params] = useSearchParams();
  const rawCode = params.get('code');
  const code = rawCode ? normalizeCode(rawCode) : undefined;
  const navigate = useNavigate();
  const service = useVerificationService();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string>();

  const submit = async (input: ReportInput) => {
    setSubmitting(true);
    setError(undefined);
    try {
      const { ref } = await service.submitReport(input);
      navigate('/report/success', { replace: true, state: { ref } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report. Try again.");
      setSubmitting(false);
    }
  };

  return (
    <>
      <TopBar title="Report a fake" />
      <div className="flex-1 px-[18px] pb-3 pt-[18px]">
        <p className="mb-4 text-[0.72rem] text-muted">
          Your report goes to the brand's anti-counterfeit team. Add what you can.
        </p>
        <ReportForm code={code} submitting={submitting} error={error} onSubmit={(input) => void submit(input)} />
      </div>
    </>
  );
}
