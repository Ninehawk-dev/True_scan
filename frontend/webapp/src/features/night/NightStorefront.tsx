import { useEffect, useRef, useState } from 'react';
import { useVerificationService } from '../../hooks/useVerificationService';
import type { Offer } from '../../lib/types';
import type { Storefront } from '../../services/storefrontService';

/**
 * Everything the brand switched on, in one block of a fixed size: a 16:9 frame and a 58px strip,
 * whatever they uploaded. Ten images cost the same height as two, so the screen never grows.
 */
export function NightStorefront({ storefront }: { storefront: Storefront }) {
  const { videoId, images, related } = storefront;
  const [playing, setPlaying] = useState(false);
  if (!videoId && images.length === 0 && related.length === 0) return null;

  return (
    <>
      {(videoId || images.length > 0) && (
        <div className="night-card night-media">
          {videoId &&
            (playing ? (
              <div className="night-frame">
                <iframe
                  src={`https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&rel=0&playsinline=1`}
                  title="Product demo"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                />
              </div>
            ) : (
              /* Nothing is fetched from YouTube until the shopper presses play. */
              <button type="button" className="night-frame" onClick={() => setPlaying(true)} aria-label="Play the product demo">
                <img src={`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`} alt="" loading="lazy" />
                <span className="night-play" aria-hidden="true">
                  ▶
                </span>
              </button>
            ))}
          {images.length > 0 && (
            <div className="night-strip">
              {images.map((src, index) => (
                <img key={src} src={src} alt={`From the brand, ${index + 1} of ${images.length}`} loading={index === 0 ? 'eager' : 'lazy'} />
              ))}
            </div>
          )}
        </div>
      )}

      {related.length > 0 && (
        <>
          <p className="night-label">You may also like</p>
          <div className="night-related">
            {related.map((item) => (
              <a key={item.url} href={item.url} target="_blank" rel="noopener noreferrer">
                {item.image_url ? <img src={item.image_url} alt="" loading="lazy" /> : <span className="ph" />}
                <b>{item.name}</b>
              </a>
            ))}
          </div>
        </>
      )}
    </>
  );
}

/** A brand's offer under a registered result, marked as an ad. Counted the same way as on the live screen. */
export function NightOffer({ offer }: { offer: Offer }) {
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
    <aside className="night-card night-pad" aria-label={`Offer from ${offer.brandName || 'the brand'}`}>
      <p className="night-label">Offer from {offer.brandName || 'the brand'} · Ad</p>
      <p className="night-h">{offer.headline}</p>
      {offer.message && <p className="night-note">{offer.message}</p>}
      {offer.couponCode && (
        <div className="night-coupon">
          <span className="night-mono code">{offer.couponCode}</span>
          <button type="button" className="night-link" onClick={() => void copyCode()}>
            {copied ? 'Copied' : 'Copy code'}
          </button>
        </div>
      )}
      {offer.ctaUrl && (
        <a
          className="night-btn night-btn-gold night-offer-link"
          href={offer.ctaUrl}
          target="_blank"
          rel="noopener noreferrer sponsored"
          onClick={() => void service.trackOffer(offer.id, 'click')}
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
