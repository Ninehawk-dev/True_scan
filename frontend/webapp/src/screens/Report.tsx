import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { TopBar } from '../components/ui/TopBar';
import { ReportForm } from '../features/ReportForm';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useVerificationService } from '../hooks/useVerificationService';
import { namesLabel, normalizeCode } from '../lib/code';
import type { ReportInput } from '../lib/types';

export function Report() {
  useDocumentTitle('Report a product');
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
      const { ref, photosKept, toBrand } = await service.submitReport(input);
      const lost = Math.max((input.photos?.length ?? 0) - photosKept, 0);
      navigate('/report/success', { replace: true, state: { ref, toBrand: toBrand ?? namesLabel(code), lost } });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send the report. Try again.");
      setSubmitting(false);
    }
  };

  return (
    <>
      <TopBar title="Report a product" />
      <div className="flex-1 px-[18px] pb-3 pt-[18px]">
        <p className="mb-4 text-[0.72rem] text-muted">
          {namesLabel(code) ? 'Your report goes to the brand.' : 'Your report goes to the TrueScan team.'} Add what you can.
        </p>
        <ReportForm code={code} looksCopied={params.get('issue') === 'copied'} submitting={submitting} error={error} onSubmit={(input) => void submit(input)} />
      </div>
    </>
  );
}
