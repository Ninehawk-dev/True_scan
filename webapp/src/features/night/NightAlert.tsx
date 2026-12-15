import { useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useVerificationService } from '../../hooks/useVerificationService';
import { formatTimes } from '../../lib/format';
import type { VerificationResult } from '../../lib/types';
import { AlertMark } from './marks';
import { useNightShell } from './useNightShell';
import { useVerdictLanding } from './useVerdictLanding';

/** Could not verify, in the calibrated demo's materials. A shopper is never told the product is fake. */
export function NightAlert({ result }: { result: VerificationResult }) {
  const navigate = useNavigate();
  const badge = useRef<HTMLSpanElement>(null);
  useNightShell();
  const notFound = result.verdict === 'not_found';
  // A photo check can fail on a genuine pack (glare, blur, wear), so it asks for a rescan first.
  const photoCheck = useVerificationService().mode === 'photo';
  const reason = notFound ? "This code doesn't match a genuine record" : 'This code has been flagged';

  const { landing } = useVerdictLanding('bad', 'Could not verify', reason, badge);

  return (
    <div className={landing ? 'night night-hold' : 'night night-rise'}>
      <div className="night-alert-head">
        <span className="night-alert-mark" role="img" aria-label="Could not verify">
          <span className="night-mark-slot" ref={badge}>
            <AlertMark size={46} />
          </span>
        </span>
        <h1>Could not verify</h1>
        <p className="night-sub">{reason}</p>
      </div>

      <div className="night-body">
        <div className="night-why">
          <p className="night-sub-strong">Why you're seeing this</p>
          <div className="row">
            <span>Code status</span>
            <b className="night-bad-ink">{notFound ? 'Not found' : 'Flagged'}</b>
          </div>
          {result.scanCount > 0 && (
            <div className="row">
              <span>Times scanned</span>
              <b>{formatTimes(result.scanCount)}</b>
            </div>
          )}
          {result.lastLocation && (
            <div className="row">
              <span>Last location</span>
              <b>{result.lastLocation}</b>
            </div>
          )}
          {result.flags.length > 0 && (
            <ul>
              {result.flags.map((flag) => (
                <li key={flag}>{flag}</li>
              ))}
            </ul>
          )}
        </div>

        {/* A flagged code still claims to be something: say what, without vouching for it. */}
        {!notFound && result.product && (
          <div className="night-card night-row">
            <div>
              <p className="night-note">This code is registered to</p>
              <p className="night-sub-strong">
                {result.product.name}
                {result.product.volume ? ` ${result.product.volume}` : ''}
              </p>
            </div>
            <span className="night-brandline">{result.product.brand}</span>
          </div>
        )}

        <div className="night-card night-pad">
          <p className="night-sub-strong">What to do</p>
          <p className="night-note">
            {photoCheck
              ? "Glare, blur or a worn label can stop a genuine pack from matching. Scan again in good light. If it still doesn't verify, report it so the brand can check."
              : "Don't use the product. Keep it and the receipt, then report it so the brand can act."}
          </p>
        </div>

        <div className="night-actions">
          <button
            type="button"
            className="night-btn night-btn-bad"
            onClick={() => navigate(`/report?code=${encodeURIComponent(result.code)}`)}
          >
            Report this product
          </button>
          <button type="button" className="night-btn night-btn-wire" onClick={() => navigate('/scan')}>
            Try scanning again
          </button>
        </div>
      </div>
    </div>
  );
}
