import { Share2 } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAsync } from '../../hooks/useAsync';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useRecall } from '../../hooks/useRecall';
import { useVerificationService } from '../../hooks/useVerificationService';
import { expiryState } from '../../lib/expiry';
import { formatDate, formatMonthYear, formatPrice } from '../../lib/format';
import { resultForProduct } from '../../lib/resultCache';
import { SweepMark } from './marks';
import { NightExpired, NightRecall, NightRecallFailed } from './NightNotices';
import { NightTopBar } from './NightTopBar';
import { useNightShell } from './useNightShell';

/** Product details, reached from the night result. Same data, same share behaviour. */
export function NightProductDetails() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const service = useVerificationService();
  const state = useAsync(() => service.getProduct(id), [service, id]);
  const [shareStatus, setShareStatus] = useState('');
  useDocumentTitle(state.status === 'success' ? state.data.name : 'Product details');
  useNightShell();

  const share = async () => {
    const url = window.location.href;
    try {
      if (typeof navigator.share === 'function') {
        await navigator.share({ title: state.status === 'success' ? state.data.name : 'Product', url });
      } else {
        await navigator.clipboard.writeText(url);
        setShareStatus('Link copied');
      }
    } catch {
      // Share sheet dismissed or clipboard blocked: nothing to report.
    }
  };

  const scanned = resultForProduct(id);
  const verified = scanned?.verdict === 'registered';
  // The serial of the unit this device scanned. Absent when the page is opened without a scan.
  const serial = scanned?.code;
  const product = state.status === 'success' ? state.data : null;
  // The same warnings as on the result: this page is also reached later, from the last check.
  const { state: recall, retry } = useRecall(serial);
  const expiry = expiryState(product?.expiryDate);
  const warned = recall.status === 'found' || expiry.state === 'expired';

  const specs = product
    ? [
        product.volume ? { key: 'Volume', value: product.volume } : null,
        product.mrp ? { key: 'MRP', value: formatPrice(product.mrp) } : null,
        product.batchNo ? { key: 'Batch no.', value: product.batchNo, mono: true } : null,
        product.expiryDate ? { key: 'Best before', value: formatMonthYear(product.expiryDate) } : null,
        product.mfgDate ? { key: 'Manufactured', value: formatDate(product.mfgDate) } : null,
        product.origin ? { key: 'Origin', value: product.origin } : null,
      ].flatMap((item) => (item ? [item] : []))
    : [];

  return (
    <div className="night">
      <NightTopBar
        title="Product details"
        right={
          <button type="button" aria-label="Share" onClick={() => void share()} className="night-icon-btn">
            <Share2 size={16} aria-hidden="true" />
          </button>
        }
      />
      {recall.status === 'found' && <NightRecall recall={recall.recall} />}
      {recall.status !== 'found' && product && expiry.state === 'expired' && (
        <NightExpired expiry={product.expiryDate} state={expiry} />
      )}
      {recall.status === 'failed' && <NightRecallFailed onRetry={retry} />}
      <div className="night-body">
        <p role="status" className="sr-only">
          {shareStatus}
        </p>
        {state.status === 'loading' && <p className="night-empty">Loading product…</p>}
        {state.status === 'error' && (
          <>
            <p className="night-empty">We couldn't load this product. {state.message}</p>
            <button type="button" className="night-btn night-btn-wire" onClick={() => navigate('/')}>
              Back to home
            </button>
          </>
        )}

        {product && (
          <>
            <div className="night-gallery">
              {product.images.length > 0 ? (
                product.images.map((src, index) => (
                  <img key={src} src={src} alt={`${product.name}, image ${index + 1}`} loading={index === 0 ? 'eager' : 'lazy'} />
                ))
              ) : (
                <span className="ph">
                  <SweepMark size={60} />
                </span>
              )}
            </div>

            <div className="night-headline">
              <div>
                <h2>{product.name}</h2>
                <p className="night-brandline">{product.brand}</p>
              </div>
              {verified && !warned && recall.status !== 'checking' && (
                <span className="night-pill">
                  <SweepMark size={16} />
                  Registered
                </span>
              )}
            </div>

            <h3 className="night-label">Specifications</h3>
            <dl className="night-grid">
              {specs.map((spec) => (
                <div className="night-cell" key={spec.key}>
                  <dt>{spec.key}</dt>
                  <dd className={spec.mono ? 'night-mono' : undefined}>{spec.value}</dd>
                </div>
              ))}
            </dl>

            {(serial || product.fssaiLicense) && (
              <div className="night-card">
                {serial && (
                  <div className="night-row">
                    <span className="night-key">Code on your pack</span>
                    <b className="night-mono">{serial}</b>
                  </div>
                )}
                {product.fssaiLicense && (
                  <div className="night-row">
                    <span className="night-key">FSSAI licence</span>
                    <b className="night-mono">{product.fssaiLicense}</b>
                  </div>
                )}
              </div>
            )}

            <h3 className="night-label">Description</h3>
            <p className="night-prose">{product.description}</p>

            <div className="night-actions-row">
              <button type="button" className="night-btn night-btn-wire" onClick={() => navigate(`/product/${product.id}/journey`)}>
                Trace journey
              </button>
              {!warned && (
                <button type="button" className="night-btn night-btn-wire" onClick={() => navigate(`/product/${product.id}/warranty`)}>
                  Register warranty
                </button>
              )}
            </div>

            {product.sellers.length > 0 && (
              <>
                <h3 className="night-label">Where to buy</h3>
                <div className="night-card night-sellers">
                  {product.sellers.map((seller, index) => (
                    <div key={seller}>
                      {index > 0 && <div className="sep" />}
                      <span>{seller}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
