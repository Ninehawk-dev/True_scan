import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { KeyValueRow } from '../components/ui/KeyValueRow';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { useVerificationService } from '../hooks/useVerificationService';
import { formatTimes } from '../lib/format';
import type { VerificationResult } from '../lib/types';
import { ProductSummaryCard } from './ProductSummaryCard';

/** Screen 6: Result — Alert, for suspicious and not_found. */
export function AlertResult({ result }: { result: VerificationResult }) {
  const navigate = useNavigate();
  const notFound = result.verdict === 'not_found';
  // A photo check can fail on a genuine pack (glare, blur, wear), so it asks for a rescan first.
  const photoCheck = useVerificationService().mode === 'photo';

  return (
    <>
      <header className="px-[18px] pb-2.5 pt-[26px] text-center">
        <VerdictBadge tone="bad" label="Could not verify" />
        <h1 className="mb-1 mt-3.5 text-xl font-semibold text-bad-ink">
          Could not verify <span aria-hidden="true">⚠</span>
        </h1>
        <p className="text-[0.72rem] text-muted">
          {notFound ? "This code doesn't match a genuine record" : 'This code has been flagged'}
        </p>
      </header>

      <div className="flex-1 px-[18px] pb-3 pt-1.5">
        <Card tone="bad">
          <h2 className="mb-1.5 font-semibold">Why you're seeing this</h2>
          <dl>
            <KeyValueRow label="Code status" value={notFound ? 'Not found' : 'Flagged'} tone="bad" />
            {result.scanCount > 0 && (
              <KeyValueRow label="Times scanned" value={formatTimes(result.scanCount)} tone="bad" />
            )}
            {result.lastLocation && <KeyValueRow label="Last location" value={result.lastLocation} />}
          </dl>
          {result.flags.length > 0 && (
            <ul className="mt-1.5 list-disc pl-5 text-[0.8rem]">
              {result.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          )}
        </Card>

        {!notFound && result.product && (
          <ProductSummaryCard className="mt-3" product={result.product} caption="This code is registered to" />
        )}

        <Card className="mt-3">
          <h2 className="mb-1 text-[0.9rem] font-semibold">What to do</h2>
          <p className="text-[0.72rem] text-muted">
            {photoCheck
              ? "Glare, blur or a worn label can stop a genuine pack from matching. Scan again in good light. If it still doesn't verify, report it so the brand can check."
              : "Don't use the product. Keep it and the receipt, then report it so the brand can act."}
          </p>
        </Card>

        <Button
          variant="bad"
          className="mt-3.5"
          onClick={() => navigate(`/report?code=${encodeURIComponent(result.code)}`)}
        >
          Report this product
        </Button>
        <Button variant="ghost" className="mt-2.5" onClick={() => navigate('/scan')}>
          Try scanning again
        </Button>
      </div>
    </>
  );
}
