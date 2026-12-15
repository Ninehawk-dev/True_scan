import { Button } from '../components/ui/Button';
import { formatDate } from '../lib/format';
import type { Recall } from '../services/recallService';

const TONES = {
  safety: { band: 'bg-bad-bg', label: 'text-bad-ink', heading: 'text-bad-ink' },
  quality: { band: 'bg-warn-bg', label: 'text-warn', heading: 'text-ink' },
  withdrawal: { band: 'bg-fill-2', label: 'text-muted', heading: 'text-ink' },
} as const;

/** Sits where the verdict badge normally does: a recall outranks everything else on the screen,
 *  while still saying plainly that the code itself is genuine. */
export function RecallNotice({ recall, codeVerified = true }: { recall: Recall; codeVerified?: boolean }) {
  const tone = TONES[recall.severity];
  return (
    <section className={`${tone.band} px-[18px] pb-4 pt-[22px]`} aria-label="Recall notice">
      <p className={`text-[0.68rem] font-semibold uppercase tracking-[0.12em] ${tone.label}`}>
        {recall.severity === 'withdrawal' ? 'Withdrawn' : 'Recall'}
      </p>
      <h1 className={`mt-1.5 text-xl font-semibold ${tone.heading}`}>{recall.headline}</h1>
      {codeVerified ? (
        <p className="mt-2 text-[0.85rem]">
          <span className="font-semibold text-ok-ink">✓ The code is genuine</span>
          <span className="text-ink"> — {recall.verifiedLine.replace(/^The code is genuine — /, '')}</span>
        </p>
      ) : (
        <p className="mt-2 text-[0.85rem] text-ink">{recall.brandName || 'The brand'} has recalled this batch.</p>
      )}
      <p className="mt-2 text-[0.85rem] text-ink">{recall.reason}</p>
      <p className="mt-2.5 text-[0.85rem] text-ink">
        <b>What to do:</b> {recall.action}
      </p>
      <p className="mt-2.5 text-[0.72rem] text-muted">
        {recall.scopeLabel} · your pack {recall.serial} · recalled {formatDate(recall.recalledOn)}
      </p>
      {recall.contactUrl || recall.noticeUrl ? (
        <div className="mt-3 flex gap-2.5">
          {recall.contactUrl ? (
            <Button className="flex-1" onClick={() => window.open(recall.contactUrl, '_blank', 'noopener')}>
              {recall.contactLabel}
            </Button>
          ) : null}
          {recall.noticeUrl ? (
            <Button variant="ghost" className="flex-1" onClick={() => window.open(recall.noticeUrl, '_blank', 'noopener')}>
              Read the full notice
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/** Shown when the recall check itself could not run, so a notice is never missed silently. */
export function RecallCheckFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <p className="mx-[18px] mt-2 rounded-xl border border-line bg-fill-2 px-3 py-2 text-[0.75rem]">
      Couldn't check for safety notices on this batch.{' '}
      <button type="button" className="font-semibold underline" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
