import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useRecall } from '../../hooks/useRecall';
import { useStartScan } from '../../hooks/useStartScan';
import { useStorefront } from '../../hooks/useStorefront';
import { expiryState } from '../../lib/expiry';
import { formatCheckedAt, formatDate, formatMonthYear, formatPrice, formatTimes } from '../../lib/format';
import { markRecalled } from '../../lib/recordScan';
import type { VerificationResult } from '../../lib/types';
import { SweepMark } from './marks';
import { MatrixShape } from './MatrixShape';
import { NightExpired, NightExpiringSoon, NightRecall, NightRecallFailed } from './NightNotices';
import { NightOffer, NightStorefront } from './NightStorefront';
import { useNightShell } from './useNightShell';
import { useVerdictLanding } from './useVerdictLanding';
import { reducedMotion } from './verdictMark';

/** How long the answer waits for the safety notices. After that it is shown with a line that they are not known. */
export const RECALL_WAIT_MS = 5000;
const CHECKING = 'Checking for safety notices';

/**
 * The registered result: the code is on the brand's list, was declared printed, and the print matched.
 * It never says the pack is genuine: a code and a print can both be copied, so the screen says what is known.
 */
export function NightRegistered({ result }: { result: VerificationResult }) {
  const navigate = useNavigate();
  const startScan = useStartScan();
  const { product } = result;
  const badge = useRef<HTMLSpanElement>(null);
  useNightShell();

  // A recall outranks the verdict on screen, and replaces any offer.
  const { state: recall, retry } = useRecall(result.code);
  useEffect(() => {
    if (recall.status === 'found' || recall.status === 'none') markRecalled(result.scanId, recall.status === 'found');
  }, [recall.status, result.scanId]);
  // An expired pack is told like a recall. Either one silences the brand's blocks and the offer.
  const expiry = expiryState(product?.expiryDate);
  const expired = expiry.state === 'expired';
  const warned = recall.status === 'found' || expired;

  // "Registered" in green is not said while a notice may still be on its way: on a slow line the shopper
  // had read it, and put the phone away, before the recall came. It stays shown once it has been.
  const [waitOver, setWaitOver] = useState(false);
  const ready = expired || recall.status !== 'checking' || waitOver;
  useEffect(() => {
    if (ready) {
      setWaitOver(true);
      return;
    }
    const timer = window.setTimeout(() => setWaitOver(true), RECALL_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [ready]);
  const noticesUnknown = recall.status === 'failed' || (recall.status === 'checking' && !expired);

  const storefront = useStorefront(product?.id, warned || recall.status === 'checking');

  const specs = [
    product?.mrp ? { key: 'MRP', value: formatPrice(product.mrp) } : null,
    product?.batchNo ? { key: 'Batch', value: product.batchNo, mono: true } : null,
    product?.expiryDate ? { key: 'Expires', value: formatMonthYear(product.expiryDate) } : null,
    product?.mfgDate ? { key: 'Made', value: formatDate(product.mfgDate) } : null,
  ].flatMap((item) => (item ? [item] : []));

  // The wait's mark finishes here: it strikes, then collapses into the badge.
  const arrival =
    recall.status === 'found'
      ? ({ tone: 'bad', word: recall.recall.headline, sub: 'Notice from the brand' } as const)
      : expired
        ? ({ tone: 'bad', word: "Don't use this product", sub: 'This pack has expired' } as const)
        : ({ tone: 'ok', word: 'Registered', sub: `Registered by ${product?.brand ?? 'the brand'}` } as const);
  const { landing } = useVerdictLanding(arrival, badge, ready ? undefined : CHECKING);
  useDocumentTitle(ready ? arrival.word : CHECKING);

  if (!ready) {
    return (
      <div className="night night-verify">
        <div className="night-verify-body" role="status">
          {/* The mark says this on a fresh scan; without it (Reduce Motion, or opened from History) the line is shown. */}
          <h1 className={landing && !reducedMotion() ? 'sr-only' : 'night-verify-line'}>{CHECKING}</h1>
        </div>
      </div>
    );
  }

  const beCareful = result.flagged || result.manyChecks;

  return (
    <div className={landing ? 'night night-hold' : 'night night-rise'}>
      {recall.status === 'found' && <NightRecall recall={recall.recall} />}
      {recall.status !== 'found' && expiry.state === 'expired' && product && (
        <NightExpired expiry={product.expiryDate} state={expiry} />
      )}
      {noticesUnknown && <NightRecallFailed onRetry={retry} />}

      {!warned && (
        // The same head as the could-not-verify screen: the mark, the verdict, one line.
        <div className="night-ok-head">
          {product?.images[0] ? <img src={product.images[0]} alt="" /> : null}
          {/* Where the wait's mark lands and stays. */}
          <span className="night-mark-slot" ref={badge}>
            <SweepMark size={76} />
          </span>
          <h1>Registered</h1>
          <p className="night-sub">
            {result.firstScan ? 'First check of this code' : `This code has been checked ${formatTimes(result.scanCount)}`}
          </p>
          <p className="night-note">
            This code is on {product?.brand ?? 'the brand'}'s list. That does not prove the pack itself is original.
          </p>
          {result.flagged ? (
            <p className="night-note" role="status">
              Copies of this label may be on sale. Check the seal and the seller before you rely on this pack, and report it if
              anything looks wrong.
            </p>
          ) : (
            result.manyChecks && (
              <p className="night-note" role="status">
                This code has been checked many times. If you didn't expect that, be careful and ask the seller where the pack came from.
              </p>
            )
          )}
          {beCareful && (
            <button
              type="button"
              className="night-btn night-btn-wire"
              onClick={() => navigate(`/report?code=${encodeURIComponent(result.code)}${result.flagged ? '&issue=copied' : ''}`)}
            >
              Report this product
            </button>
          )}
        </div>
      )}

      <div className="night-body">
        {product && (
          <div>
            <p className="night-brandline">{product.brand}</p>
            <h2 className="night-name">
              {product.name}
              {product.volume ? ` ${product.volume}` : ''}
            </h2>
          </div>
        )}

        {specs.length > 0 && (
          <dl className="night-grid">
            {specs.map((spec) => (
              <div className="night-cell" key={spec.key}>
                <dt>{spec.key}</dt>
                <dd className={spec.mono ? 'night-mono' : undefined}>{spec.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <div className="night-card">
          <div className="night-row">
            <span className="night-key">Code on pack</span>
            <b className="night-mono">{result.code}</b>
          </div>
          {result.scannedAt && (
            <div className="night-row">
              <span className="night-key">Checked on</span>
              <b>{formatCheckedAt(result.scannedAt)}</b>
            </div>
          )}
        </div>

        {expiry.state === 'soon' && product && <NightExpiringSoon expiry={product.expiryDate} days={expiry.days} />}

        {result.offer && !warned && recall.status !== 'checking' && <NightOffer offer={result.offer} />}

        <div className="night-actions">
          {storefront?.storeUrl && !warned && (
            <button
              type="button"
              className="night-btn night-btn-gold"
              onClick={() => window.open(storefront.storeUrl, '_blank', 'noopener')}
            >
              {storefront.storeLabel || 'Visit the brand store'}
            </button>
          )}
          <div className="night-actions-row">
            {product && (
              <button type="button" className="night-btn night-btn-wire" onClick={() => navigate(`/product/${product.id}`)}>
                Full details
              </button>
            )}
            <button type="button" className="night-btn night-btn-wire" onClick={() => startScan()}>
              Scan another
            </button>
          </div>
          {product && (
            <button
              type="button"
              className="night-btn night-btn-wire"
              onClick={() => navigate(`/product/${product.id}/journey`)}
            >
              Trace journey
            </button>
          )}
        </div>

        {storefront && !warned && <NightStorefront storefront={storefront} />}

        {result.shape && result.shape.length > 0 && <MatrixShape shape={result.shape} />}
      </div>
    </div>
  );
}
