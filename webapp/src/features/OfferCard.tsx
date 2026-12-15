import { useEffect, useRef, useState } from 'react';
import { useVerificationService } from '../hooks/useVerificationService';
import type { Offer } from '../lib/types';

/** A brand's offer under a genuine result, marked as an ad. */
export function OfferCard({ offer }: { offer: Offer }) {
  const service = useVerificationService();
  const viewed = useRef(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    void service.trackOffer(offer.id, 'view');
  }, [offer.id, service]);

  const copyCode = async () => {
    if (!offer.couponCode) return;
    try {
      await navigator.clipboard.writeText(offer.couponCode);
      setCopied(true);
    } catch {
      // Clipboard blocked: the code stays visible to copy by hand.
    }
    void service.trackOffer(offer.id, 'copy');
  };

  return (
    <aside
      aria-label={`Offer from ${offer.brandName || 'the brand'}`}
      className="mt-3 flex flex-col gap-1 rounded-xl border border-line-strong bg-panel p-3.5"
    >
      <p className="text-[0.72rem] text-muted">Offer from {offer.brandName || 'the brand'} · Ad</p>
      <p className="font-semibold">{offer.headline}</p>
      {offer.message && <p className="text-[0.84rem]">{offer.message}</p>}
      {offer.couponCode && (
        <div className="mt-1.5 flex items-center gap-3">
          <span className="rounded-md border border-dashed border-line-strong px-2 py-1 font-mono text-[0.84rem]">
            {offer.couponCode}
          </span>
          <button type="button" onClick={() => void copyCode()} className="text-[0.8rem] font-semibold underline">
            {copied ? 'Copied' : 'Copy code'}
          </button>
        </div>
      )}
      {offer.ctaUrl && (
        <a
          href={offer.ctaUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => void service.trackOffer(offer.id, 'click')}
          className="mt-2.5 inline-flex w-full items-center justify-center rounded-xl bg-brass px-4 py-3 text-[0.9rem] font-semibold text-brass-ink hover:brightness-95"
        >
          Shop now
        </a>
      )}
      <span aria-live="polite" className="sr-only">
        {copied ? 'Code copied' : ''}
      </span>
    </aside>
  );
}
