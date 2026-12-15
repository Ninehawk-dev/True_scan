import { formatDate, formatMonthYear } from '../../lib/format';
import { expiredFor, type ExpiryState } from '../../lib/expiry';
import type { Recall } from '../../services/recallService';

/** Recalls sit in the warn tone, which keeps red meaning one thing: don't use this pack. */
const BAND = {
  safety: 'night-band-bad',
  quality: 'night-band-warn',
  withdrawal: 'night-band-warn',
} as const;

/** A notice outranks the verdict, while still saying plainly that the code itself is genuine. */
export function NightRecall({ recall }: { recall: Recall }) {
  return (
    <section className={`night-band ${BAND[recall.severity]}`} aria-label="Recall notice">
      <p className="tagline">{recall.severity === 'withdrawal' ? 'Withdrawn' : 'Recall'}</p>
      <h1>{recall.headline}</h1>
      <p>
        <span className="ok">✓ The code is genuine</span>{' '}
        <span>— {recall.verifiedLine.replace(/^The code is genuine — /, '')}</span>
      </p>
      <p>{recall.reason}</p>
      <p>
        <b>What to do:</b> {recall.action}
      </p>
      <p className="meta">
        {recall.scopeLabel} · your pack {recall.serial} · recalled {formatDate(recall.recalledOn)}
      </p>
      {(recall.contactUrl || recall.noticeUrl) && (
        <div className="night-actions night-band-actions">
          {recall.contactUrl && (
            <button
              type="button"
              className={`night-btn ${recall.severity === 'safety' ? 'night-btn-bad' : 'night-btn-warn'}`}
              onClick={() => window.open(recall.contactUrl, '_blank', 'noopener')}
            >
              {recall.contactLabel}
            </button>
          )}
          {recall.noticeUrl && (
            <button
              type="button"
              className="night-btn night-btn-wire"
              onClick={() => window.open(recall.noticeUrl, '_blank', 'noopener')}
            >
              Read the full notice
            </button>
          )}
        </div>
      )}
      <div className="night-stripe" />
    </section>
  );
}

/** An expired pack is told like a recall: the code is real, the product is out of date. */
export function NightExpired({
  expiry,
  state,
}: {
  expiry: string;
  state: Extract<ExpiryState, { state: 'expired' }>;
}) {
  return (
    <section className="night-band night-band-bad" aria-label="Expiry warning">
      <p className="tagline">Expired</p>
      <h1>Don't use this product</h1>
      <p>
        <span className="ok">✓ The code is genuine</span>{' '}
        <span>
          — but this pack expired in {formatMonthYear(expiry)}, {expiredFor(state.months)}.
        </span>
      </p>
      <p>
        <b>What to do:</b> don't use it, and tell the shop you bought it from.
      </p>
      <div className="night-stripe" />
    </section>
  );
}

/** Close to the date, but still usable: a quiet line rather than an alarm. */
export function NightExpiringSoon({ expiry, days }: { expiry: string; days: number }) {
  return (
    <p className="night-soon">
      <b>Use by {formatMonthYear(expiry)}</b> — this pack expires in{' '}
      {days === 0 ? 'less than a day' : days === 1 ? 'a day' : `${days} days`}.
    </p>
  );
}

/** Shown when the recall check itself could not run, so a notice is never missed silently. */
export function NightRecallFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="night-soon night-recall-failed">
      Couldn't check for safety notices on this batch.{' '}
      <button type="button" className="night-link-plain" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
