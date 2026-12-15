import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { VerdictBadge } from '../components/ui/VerdictBadge';
import { formatDate, formatMonthYear } from '../lib/format';
import type { VerificationResult } from '../lib/types';
import { useRecall } from '../hooks/useRecall';
import { useStorefront } from '../hooks/useStorefront';
import { expiryState } from '../lib/expiry';
import { ExpiredNotice, ExpiringSoon } from './ExpiryNotice';
import { OfferCard } from './OfferCard';
import { RecallCheckFailed, RecallNotice } from './RecallNotice';
import { StorefrontBlocks } from './StorefrontBlocks';
import { ProductSummaryCard } from './ProductSummaryCard';
import { SpecList } from './SpecList';

/** Screen 5: Result — Genuine. */
export function GenuineResult({ result }: { result: VerificationResult }) {
  const navigate = useNavigate();
  const { product } = result;
  // A recall outranks the verdict on screen, and replaces any offer.
  const { state: recall, retry } = useRecall(result.code);
  // An expired pack is told like a recall. Either one silences the brand's blocks and the offer.
  const expiry = expiryState(product?.expiryDate);
  const warned = recall.status === 'found' || expiry.state === 'expired';
  const storefront = useStorefront(product?.id, warned);

  return (
    <>
      {recall.status === 'found' ? <RecallNotice recall={recall.recall} /> : null}
      {recall.status !== 'found' && expiry.state === 'expired' && product ? (
        <ExpiredNotice expiry={product.expiryDate} state={expiry} />
      ) : null}
      {recall.status === 'failed' ? <RecallCheckFailed onRetry={retry} /> : null}
      <header className="px-[18px] pb-2.5 pt-[26px] text-center" hidden={warned}>
        <VerdictBadge tone="ok" label="Genuine" />
        <h1 className="mb-1 mt-3.5 text-xl font-semibold text-ok-ink">
          Genuine product <span aria-hidden="true">✓</span>
        </h1>
        <p className="text-[0.72rem] text-muted">Verified against the manufacturer's registry</p>
      </header>

      <div className="flex-1 px-[18px] pb-3 pt-1.5">
        {product && (
          <>
            <ProductSummaryCard product={product} firstScan={result.firstScan} />
            <SpecList
              className="mt-3"
              items={[
                { label: 'Batch no.', value: product.batchNo },
                { label: 'Mfg date', value: formatDate(product.mfgDate) },
                { label: 'Expires', value: formatMonthYear(product.expiryDate) },
                { label: 'Origin', value: product.origin },
              ]}
            />
            {expiry.state === 'soon' ? <ExpiringSoon expiry={product.expiryDate} days={expiry.days} /> : null}
            <Button className="mt-3.5" onClick={() => navigate(`/product/${product.id}`)}>
              View full product details
            </Button>
          </>
        )}
        {result.offer && !warned && <OfferCard offer={result.offer} />}
        {storefront && !warned ? <StorefrontBlocks storefront={storefront} /> : null}
        <div className="mt-2.5 flex gap-2.5">
          {product && (
            <Button variant="ghost" className="flex-1" onClick={() => navigate(`/product/${product.id}/journey`)}>
              Trace journey
            </Button>
          )}
          <Button variant="ghost" className="flex-1" onClick={() => navigate('/scan')}>
            Scan another
          </Button>
        </div>
      </div>
    </>
  );
}
