import { useCallback, useEffect, useState } from 'react';
import {
  CalibrationError,
  fetchDecisions,
  fetchPublishStatus,
  publishModel,
  restoreModel,
  withdrawModel,
  type Decisions,
  type PublishStatus,
} from '../services/calibrationService';

const CARD = 'rounded-xl border border-line bg-panel p-3.5';
const BTN = 'rounded-lg border border-line-strong px-3 py-2 text-[0.85rem] font-semibold';
const PRIMARY = 'rounded-lg bg-brass px-3 py-2 text-[0.85rem] font-semibold text-brass-ink';

function when(iso: string | undefined): string {
  if (!iso) return '—';
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleString();
}

/**
 * Moving the calibration to the live scanner. Teaching and calibrating never reach a shopper;
 * only publishing does, so this is the one place it can happen and it always shows what would
 * change first.
 */
export function PublishPanel() {
  const [status, setStatus] = useState<PublishStatus | null>(null);
  const [decisions, setDecisions] = useState<Decisions | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<'publish' | 'withdraw' | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await fetchPublishStatus());
      setError('');
      // Best effort: the panel is useful even if this part can't be read.
      setDecisions(await fetchDecisions().catch(() => null));
    } catch (err) {
      setError(err instanceof CalibrationError ? err.message : 'Could not read the publishing status.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (run: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await run();
      setConfirming(null);
      await load();
    } catch (err) {
      setError(err instanceof CalibrationError ? err.message : 'That did not go through.');
    } finally {
      setBusy(false);
    }
  };

  if (!status) {
    return (
      <section className={`${CARD} min-h-[188px]`}>
        <h2 className="text-[0.9rem] font-semibold">The live scanner</h2>
        <p className="mt-1 text-[0.78rem] text-muted">{error || 'Reading…'}</p>
      </section>
    );
  }

  // An older engine, or one that has never published, may leave these out.
  const live = status.live ?? null;
  const candidate = status.candidate ?? null;
  const isLive = status.candidate_is_live ?? false;
  const flips = status.flips ?? { scans: 0, changed: 0, to_genuine: 0, to_counterfeit: 0, undecided: 0 };
  const history = status.history ?? [];
  const canPublish = Boolean(candidate?.ready) && !isLive;

  return (
    <section className={`${CARD} min-h-[188px]`}>
      <h2 className="text-[0.9rem] font-semibold">The live scanner</h2>
      <p className="mt-1 text-[0.78rem] text-muted">
        Teaching and calibrating here change nothing a shopper sees. Only publishing does.
      </p>

      <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[0.8rem]">
        <dt className="text-muted">Shoppers are judged by</dt>
        <dd className="text-right font-semibold">
          {live ? `calibration v${live.version}` : 'the engine’s own thresholds'}
        </dd>
        {live && (
          <>
            <dt className="text-muted">Published</dt>
            <dd className="text-right">{when(live.published_at)}</dd>
          </>
        )}
        <dt className="text-muted">Here in calibration</dt>
        <dd className="text-right">
          {candidate?.ready ? (isLive ? 'same as live' : 'newer than live') : 'not ready yet'}
        </dd>
      </dl>

      {candidate?.ready && (
        <div className="mt-3 rounded-lg bg-fill-2 p-3">
          <p className="text-[0.8rem] font-semibold">If this were published</p>
          <p className="mt-1 text-[0.78rem]">
            Of the last <b>{flips.scans}</b> scans, <b>{flips.changed}</b> would have been judged
            differently — {flips.to_counterfeit} genuine → could not verify, {flips.to_genuine} the
            other way.
          </p>
          {flips.undecided > 0 && (
            <p className="mt-1 text-[0.72rem] text-muted">
              {flips.undecided} could not be judged by this model and would keep the engine’s verdict.
            </p>
          )}
        </div>
      )}

      {error && (
        <p role="alert" className="mt-2 text-[0.78rem] text-bad-ink">
          {error}
        </p>
      )}

      {confirming === 'publish' ? (
        <div className="mt-3 rounded-lg border border-line-strong p-3">
          <p className="text-[0.82rem] font-semibold">Publish to the live scanner?</p>
          <p className="mt-1 text-[0.78rem] text-muted">
            From then on shoppers are judged by this calibration instead of the engine’s thresholds.
            You can undo it here at any time.
          </p>
          <div className="mt-2.5 flex gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void act(() => publishModel())}>
              {busy ? 'Publishing…' : 'Yes, publish'}
            </button>
            <button type="button" className={BTN} disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : confirming === 'withdraw' ? (
        <div className="mt-3 rounded-lg border border-line-strong p-3">
          <p className="text-[0.82rem] font-semibold">Go back to the engine’s thresholds?</p>
          <p className="mt-1 text-[0.78rem] text-muted">
            Shoppers are judged exactly as they were before anything was published. Nothing is lost.
          </p>
          <div className="mt-2.5 flex gap-2">
            <button type="button" className={PRIMARY} disabled={busy} onClick={() => void act(() => withdrawModel())}>
              {busy ? 'Working…' : 'Yes, go back'}
            </button>
            <button type="button" className={BTN} disabled={busy} onClick={() => setConfirming(null)}>
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* No dead button: when there is nothing to publish, say why. */}
          {canPublish ? (
            <button type="button" className={PRIMARY} onClick={() => setConfirming('publish')}>
              Publish to the live scanner
            </button>
          ) : (
            <p className="text-[0.78rem] text-muted">
              {!candidate?.ready
                ? 'Nothing to publish yet — teach a few more scans, then calibrate.'
                : 'This calibration is already live. Calibrate again to have something new to publish.'}
            </p>
          )}
          {live && (
            <button type="button" className={BTN} onClick={() => setConfirming('withdraw')}>
              Back to engine thresholds
            </button>
          )}
        </div>
      )}

      {decisions && decisions.judged > 0 && (
        <div className="mt-3 border-t border-line pt-3">
          <p className="text-[0.8rem] font-semibold">Since it went live</p>
          <p className="mt-1 text-[0.78rem]">
            <b>{decisions.judged}</b> scans judged by v{decisions.version}; the engine would have
            disagreed on <b>{decisions.differed}</b>
            {decisions.differed > 0 &&
              ` — ${decisions.to_counterfeit} it turned away, ${decisions.to_genuine} it let through`}
            .
          </p>
          {decisions.recent.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1">
              {decisions.recent.slice(0, 6).map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 text-[0.74rem]">
                  <span className="text-muted">{when(row.at)}</span>
                  <span>
                    <b>{row.verdict === 'AUTHENTIC' ? 'genuine' : 'could not verify'}</b>
                    {row.engine_verdict && row.engine_verdict !== row.verdict && (
                      <span className="text-muted">
                        {' '}
                        · engine said {row.engine_verdict === 'AUTHENTIC' ? 'genuine' : 'could not verify'}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {history.length > 1 && (
        <details className="mt-3">
          <summary className="cursor-pointer text-[0.78rem] text-muted">Earlier versions</summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {history.map((version) => (
              <li key={version.version} className="flex items-center justify-between gap-3 text-[0.78rem]">
                <span>
                  v{version.version} · {when(version.published_at)}
                  {live?.version === version.version ? ' · live' : ''}
                </span>
                {live?.version !== version.version && (
                  <button
                    type="button"
                    className="font-semibold underline"
                    disabled={busy}
                    onClick={() => void act(() => restoreModel(version.version))}
                  >
                    Put back
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
