/**
 * The seal bench: one scanner that checks the pattern and the seal in a single pass.
 *
 * A third scanner, separate from the shopper's and from the calibrated one, changing nothing
 * about either. The pattern half goes to the engine's read-only endpoint, so it answers with
 * whatever calibration is live and records nothing; the seal half never leaves the phone.
 *
 * It runs as one continuous action. The camera opens once and stays open: photograph the
 * SecureCode, keep holding the label while that is checked, then the outline on screen
 * becomes the seal band's own shape and the band is read from the live preview.
 *
 * The two answers combine in one direction only. If the pattern does not come back genuine
 * the seal is not read and not mentioned — a label that might be a copy cannot vouch for the
 * pack, and "seal intact" beside a failed check reads as reassurance it has not earned.
 */
import { ArrowLeft, CheckCircle2, CircleHelp, ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { SealCamera, type BandGuide } from '../features/seam/SealCamera';
import { addFrame, emptyTally, sawWords, settle, type Tally } from '../features/seam/tally';
import { combine, sealFrom, sealWords, type SealModel, type SealState } from '../features/seam/verdict';
import { measurePhoto, type FrameReading } from '../features/seam/useStripCamera';
import {
  addReading, fetchLabelBand, fetchSeamSummary, removeReading, resetSeam, verifyPattern,
  type PatternOutcome, type StoredReading,
} from '../services/seamService';

const CARD = 'rounded-xl border border-line bg-panel p-3.5';
const BTN = 'rounded-lg border border-line-strong px-3 py-2 text-[0.85rem] font-semibold disabled:opacity-40';
const PRIMARY = 'rounded-lg bg-brass px-4 py-2.5 text-[0.9rem] font-semibold text-brass-ink disabled:opacity-40';

type Phase = 'ready' | 'code' | 'checking' | 'band' | 'done';

const mm = (value: number | undefined) => (value === undefined ? '—' : `${value.toFixed(2)} mm`);

export function SeamCheck() {
  const [phase, setPhase] = useState<Phase>('ready');
  const [model, setModel] = useState<SealModel | null>(null);
  const [readings, setReadings] = useState<StoredReading[]>([]);
  const [tally, setTally] = useState<Tally>(emptyTally);
  const [pattern, setPattern] = useState<PatternOutcome | null>(null);
  const [guide, setGuide] = useState<BandGuide | null>(null);
  const [bandNote, setBandNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** The frame the measurement actually worked on, kept so a failed read can be looked at. */
  const [kept, setKept] = useState<string | null>(null);
  const tallyRef = useRef<Tally>(emptyTally);

  const load = useCallback(async () => {
    try {
      const summary = await fetchSeamSummary();
      setModel(summary.model);
      setReadings(summary.readings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Ask for the band to be photographed. Nothing is read until the shutter goes. */
  const readBand = useCallback(() => {
    tallyRef.current = emptyTally;
    setTally(emptyTally);
    setNotice(null);
    setPhase('band');
  }, []);

  /**
   * The photo goes off to be checked while the camera stays live, so the moment the answer
   * lands the outline becomes the band's own and the seal reading begins.
   */
  async function onCapture(photo: Blob) {
    // The band half: the shutter photographs the band, and that photograph is the reading.
    if (phase === 'band') {
      await readPhotos([photo]);
      return;
    }
    setPhase('checking');
    setPattern(null);
    setGuide(null);
    setBandNote(null);
    setError(null);
    setNotice(null);
    let outcome: PatternOutcome;
    try {
      outcome = await verifyPattern(photo);
      setPattern(outcome);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The pattern check failed.');
      setPhase('done');
      return;
    }
    // A label that did not verify says nothing about its pack, so the seal is not read at all.
    if (outcome.verdict !== 'AUTHENTIC') {
      setPhase('done');
      return;
    }
    if (outcome.serial) {
      try {
        const found = await fetchLabelBand(outcome.serial);
        if (found.band) setGuide({ aspect: found.band.aspect, orientation: found.band.orientation });
        else setBandNote(found.reason ?? null);
      } catch {
        // The outline falls back to a plain strip; the reading does not depend on it.
      }
    }
    readBand();
  }

  /**
   * Read the band from a photograph.
   *
   * Both halves of this bench work from stills rather than the live preview, because a still
   * is the better picture by a distance — taken on purpose, held steady, focus and exposure
   * settled — and the thinnest bar in the band is three tenths of a millimetre. Reading
   * several snatched frames never made up for reading one sharp one.
   *
   * Several photographs can be given and the clearest is used, judged by how many bars it
   * read. Two faces photographed separately still cannot be compared: the measurement rests
   * on both halves meeting one shared fold line, and two pictures have no line in common. A
   * corner photographed from an angle shows both halves at once and works as one photo.
   */
  async function readPhotos(files: Blob[]) {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      let best: FrameReading | null = null;
      for (const file of files) {
        const got = await measurePhoto(file);
        if (!got) continue;
        if (!best || (got.reading.saw?.tracks ?? 0) > (best.reading.saw?.tracks ?? 0)) best = got;
      }
      if (!best) {
        setError("That file couldn't be read as an image.");
        return;
      }
      setKept(best.picture ?? null);
      tallyRef.current = addFrame(emptyTally, best.reading);
      setTally(tallyRef.current);
      if (files.length > 1) {
        setNotice(`Read ${files.length} photos and used the clearest. Two faces photographed separately `
          + 'cannot be compared yet — a photo of the corner showing both halves can.');
      }
      setPhase('done');
    } finally {
      setBusy(false);
    }
  }

  function scanAnother() {
    setPattern(null);
    setGuide(null);
    setBandNote(null);
    setTally(emptyTally);
    tallyRef.current = emptyTally;
    setNotice(null);
    setError(null);
    setPhase('code');
  }

  const reading = settle(tally);
  const seal: SealState = sealFrom(model, reading);
  const outcome = pattern ? combine(pattern.verdict, seal) : null;

  async function teach(truth: 'sealed' | 'opened') {
    if (!reading) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await addReading({
        truth,
        slip_mm: Number(reading.slipMm.toFixed(4)),
        spread_mm: Number(reading.spreadMm.toFixed(4)),
        bars: reading.bars,
        frames: reading.frames,
        serial: pattern?.serial ?? null,
      });
      setModel(saved.model);
      await load();
      setNotice(saved.model.ready
        ? `Saved as a ${truth} pack. Anything under ${mm(saved.model.unsure_low_mm)} now reads as sealed.`
        : `Saved as a ${truth} pack. ${saved.model.reason ?? ''}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that reading.");
    } finally {
      setBusy(false);
    }
  }

  async function drop(id: number) {
    setBusy(true);
    try {
      const out = await removeReading(id);
      setModel(out.model);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't remove that reading.");
    } finally {
      setBusy(false);
    }
  }

  async function wipe() {
    if (!window.confirm('Delete every seal reading and start again? Calibration and scan data are not touched.')) return;
    setBusy(true);
    try {
      const out = await resetSeam();
      setModel(out.model);
      await load();
      setNotice('Every seal reading deleted.');
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reset.");
    } finally {
      setBusy(false);
    }
  }

  const hint = phase === 'code'
    ? 'Fit the whole SecureCode inside the frame, then tap the shutter.'
    : phase === 'checking'
      ? 'Checking the pattern…'
      : phase === 'band'
        ? 'Fill the outline with the seal band, square on and close, then tap the shutter.'
        : '';
  const progress = phase === 'checking' ? 0.5 : 0;
  const needsPasscode = error !== null && error.includes('passcode');

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Link to="/calibrate" className="text-muted" aria-label="Back to calibration">
          <ArrowLeft size={20} />
        </Link>
        <h1 className="text-[1.05rem] font-semibold">Seal check</h1>
      </header>

      <main className="mx-auto grid w-full max-w-xl gap-3 p-4">
        {phase === 'ready' ? (
          <>
            <p className="text-[0.85rem] leading-relaxed text-muted">
              Checks the SecureCode and the seal band in one pass, without closing the camera in between. The
              pattern is judged by the calibration that is live now; this bench never changes it. Seal readings
              are kept here and nowhere else.
            </p>
            <button type="button" className={PRIMARY} onClick={() => setPhase('code')}>
              Start the camera
            </button>
          </>
        ) : null}

        {needsPasscode ? (
          <p className={`${CARD} text-[0.85rem]`}>
            {error}{' '}
            <Link to="/calibrate" className="font-semibold text-brass underline">Open Calibration</Link>
          </p>
        ) : null}

        {phase !== 'ready' ? (
          <SealCamera
            mode={phase === 'code' ? 'code' : phase === 'band' ? 'band' : 'waiting'}
            guide={guide}
            hint={hint}
            progress={progress}
            onCapture={(photo) => void onCapture(photo)}
            onPhoto={(files) => void readPhotos(files)}
            onCameraError={setError}
          />
        ) : null}

        {phase === 'checking' ? (
          <p className={`${CARD} text-[0.85rem] font-semibold`} aria-live="polite">
            Pattern processing…
          </p>
        ) : null}

        {phase === 'band' ? (
          <p className={`${CARD} text-[0.82rem] leading-relaxed text-muted`} aria-live="polite">
            Pattern checked{pattern?.product ? `: ${pattern.product}` : ''}.{' '}
            {busy ? 'Reading the photo…' : 'Now photograph the seal band.'} Get close enough that the band fills
            the outline — the bars are a third of a millimetre wide, so the closer the better.
            {guide ? ` This label's band runs ${guide.orientation}.` : ''}
          </p>
        ) : null}

        {phase === 'done' && outcome ? (
          <Outcome
            outcome={outcome}
            pattern={pattern}
            reading={reading}
            bandNote={bandNote}
            onSealAgain={readBand}
            onAnother={scanAnother}
          />
        ) : null}

        {phase === 'done' && !outcome ? (
          <div className={`${CARD} grid gap-3`}>
            <p className="text-[0.9rem] font-semibold text-bad">{error ?? 'The pattern could not be checked.'}</p>
            <button type="button" className={PRIMARY} onClick={scanAnother}>Try again</button>
          </div>
        ) : null}

        {/* Offered after every scan that got as far as the seal, whether or not there was
            anything to read — so a blank reading explains itself instead of the option
            quietly disappearing. */}
        {phase === 'done' && outcome?.show === 'genuine' ? (
          <Teach reading={reading} tally={tally} kept={kept} busy={busy}
                 onTeach={(truth) => void teach(truth)} onSealAgain={readBand} />
        ) : null}

        {notice ? <p className={`${CARD} text-[0.85rem] text-ok`} role="status">{notice}</p> : null}
        {error && !needsPasscode && phase !== 'done' ? (
          <p className={`${CARD} text-[0.85rem] text-bad`} role="alert">{error}</p>
        ) : null}

        {phase === 'ready' || phase === 'done' ? (
          <Bench model={model} readings={readings} busy={busy} onDrop={(id) => void drop(id)} onWipe={() => void wipe()} />
        ) : null}
      </main>
    </div>
  );
}

function Outcome({ outcome, pattern, reading, bandNote, onSealAgain, onAnother }: {
  outcome: ReturnType<typeof combine>;
  pattern: PatternOutcome | null;
  reading: ReturnType<typeof settle>;
  bandNote: string | null;
  onSealAgain(): void;
  onAnother(): void;
}) {
  const words = outcome.seal ? sealWords(outcome.seal) : null;
  const genuine = outcome.show === 'genuine';
  const sealed = outcome.seal === 'sealed';
  const opened = outcome.seal === 'opened';
  return (
    <div className={`${CARD} grid gap-3`} aria-live="polite">
      <div className="flex items-start gap-2.5">
        {genuine ? <CheckCircle2 size={22} className="text-ok" /> : <CircleHelp size={22} className="text-warn" />}
        <div>
          <p className="text-[1rem] font-semibold">{genuine ? 'Genuine' : 'Could not verify'}</p>
          <p className="text-[0.82rem] leading-relaxed text-muted">
            {genuine
              ? `${pattern?.product ?? 'This product'}${pattern?.serial ? ` · ${pattern.serial}` : ''}`
              : 'The SecureCode on this label did not check out. Nothing is said about the seal, because a label '
                + 'that did not verify cannot vouch for the pack.'}
          </p>
        </div>
      </div>

      {words ? (
        <div
          className={`grid gap-1 rounded-lg border p-3 ${
            sealed ? 'border-ok/40 bg-ok-bg' : opened ? 'border-warn/40 bg-warn-bg' : 'border-line bg-fill-2'
          }`}
        >
          <div className="flex items-center gap-2">
            {sealed ? <ShieldCheck size={18} className="text-ok" /> : null}
            {opened ? <ShieldAlert size={18} className="text-warn" /> : null}
            <p className="text-[0.95rem] font-semibold">{words.title}</p>
          </div>
          <p className="text-[0.82rem] leading-relaxed text-muted">{words.detail}</p>
          {bandNote ? <p className="text-[0.78rem] text-muted">{bandNote}</p> : null}
          {reading ? (
            <p className="text-[0.75rem] text-muted">
              Slip {mm(Math.abs(reading.slipMm))} · {reading.bars} bars
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-wrap gap-2">
        {/* The pattern is already verified, so reading the seal again must not re-check it. */}
        {genuine ? (
          <button type="button" className={PRIMARY} onClick={onSealAgain}>Read the seal again</button>
        ) : null}
        <button type="button" className={BTN} onClick={onAnother}>Scan another label</button>
      </div>
    </div>
  );
}

function Teach({ reading, tally, kept, busy, onTeach, onSealAgain }: {
  reading: ReturnType<typeof settle>;
  tally: Tally;
  kept: string | null;
  busy: boolean;
  onTeach(truth: 'sealed' | 'opened'): void;
  onSealAgain(): void;
}) {
  return (
    <div className={`${CARD} grid gap-3`}>
      <div>
        <p className="text-[0.9rem] font-semibold">Teach this pack</p>
        <p className="text-[0.8rem] leading-relaxed text-muted">
          {reading
            ? `Measured ${mm(Math.abs(reading.slipMm))} of slip across ${reading.bars} bars, with the bars `
              + `agreeing to ${mm(reading.spreadMm)}. Say what this pack really was.`
            : 'No seal band was read, so there is nothing to teach from this scan. Read the seal again with the '
              + 'whole band inside the outline and the phone square to it.'}
        </p>
        {!reading ? (
          // What the camera actually managed, so a refusal can be acted on rather than guessed at.
          <>
            <p className="mt-1 text-[0.75rem] leading-relaxed text-muted">{sawWords(tally.furthest)}</p>
            {kept ? (
              // The picture the measurement worked on, so a refusal can be looked at rather
              // than argued about. Press and hold to save it.
              <figure className="mt-2">
                <img src={kept} alt="The photo the seal check measured" className="w-full rounded-lg border border-line" />
                <figcaption className="mt-1 text-[0.72rem] text-muted">
                  What the seal check measured. Press and hold to save it, if it needs looking at.
                </figcaption>
              </figure>
            ) : null}
          </>
        ) : null}
      </div>
      {reading ? (
        <div className="flex gap-2">
          <button type="button" className={BTN} disabled={busy} onClick={() => onTeach('sealed')}>
            It was sealed
          </button>
          <button type="button" className={BTN} disabled={busy} onClick={() => onTeach('opened')}>
            It had been opened
          </button>
        </div>
      ) : (
        <button type="button" className={BTN} onClick={onSealAgain}>Read the seal again</button>
      )}
    </div>
  );
}

function Bench({ model, readings, busy, onDrop, onWipe }: {
  model: SealModel | null;
  readings: StoredReading[];
  busy: boolean;
  onDrop(id: number): void;
  onWipe(): void;
}) {
  if (!model) return null;
  const sealed = model.sealed ?? 0;
  const opened = model.opened ?? 0;
  return (
    <div className={`${CARD} grid gap-3`}>
      <p className="text-[0.9rem] font-semibold">Where the seal check stands</p>
      {model.ready ? (
        <div className="grid gap-1 text-[0.82rem] leading-relaxed text-muted">
          <p>
            Taught on {sealed} sealed packs and {opened} opened ones. Under {mm(model.unsure_low_mm)} reads as
            sealed, over {mm(model.unsure_high_mm)} as opened, and in between it says it cannot tell.
          </p>
          <p>
            {model.separated
              ? 'The two kinds do not overlap at all so far.'
              : 'The two kinds overlap, so the span where it will not answer is wide. More packs would narrow it.'}
            {' '}Gets {Math.round((model.accuracy ?? 0) * 100)}% of the taught packs right.
          </p>
        </div>
      ) : (
        <p className="text-[0.82rem] leading-relaxed text-muted">
          {model.reason ?? 'Not taught yet.'} So far {sealed} sealed and {opened} opened. Until both sides are
          taught, every pack comes back as “seal not checked”.
        </p>
      )}

      {readings.length ? (
        <ul className="grid gap-1.5">
          {readings.slice(0, 8).map((row) => (
            <li key={row.id} className="flex items-center justify-between gap-2 text-[0.8rem]">
              <span className="text-muted">
                {row.truth === 'sealed' ? 'Sealed' : 'Opened'} · {mm(Math.abs(row.slip_mm))} · {row.bars} bars
              </span>
              <button
                type="button"
                className="text-muted disabled:opacity-40"
                disabled={busy}
                aria-label={`Remove the ${row.truth} reading of ${mm(Math.abs(row.slip_mm))}`}
                onClick={() => onDrop(row.id)}
              >
                <Trash2 size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}

      {readings.length ? (
        <button type="button" className={BTN} disabled={busy} onClick={onWipe}>
          Delete every seal reading
        </button>
      ) : null}
    </div>
  );
}

export default SeamCheck;
