import { ChevronDown } from 'lucide-react';
import { Suspense, lazy, useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  CalibrationError,
  calibrateNow,
  checkScan,
  measureStored,
  fetchSummary,
  removeScan,
  resetCalibration,
  setStoredPasscode,
  storedPasscode,
  submitScan,
  BENCH_TRUTHS,
  fetchBench,
  setStoredBenchSetting,
  storedBenchSetting,
  truthWord,
  type BenchSetting,
  type BenchSummary,
  type CalibrationSummary,
  type CheckOutcome,
  type ScanOutcome,
  type Truth,
} from '../services/calibrationService';
import { isCalibratedDemo, setCalibratedDemo } from '../services/demoMode';
import { PhoneCheck } from '../features/PhoneCheck';
import { PublishPanel } from '../features/PublishPanel';
import { noteCapture, takeCaptureNote } from '../lib/captureNote';
import { cx } from '../lib/cx';
import { prepareLabelPhoto } from '../lib/labelCrop';
import { phoneName } from '../lib/phoneName';

// The consumer scanner's own camera.
const LabelPhoto = lazy(() => import('../features/LabelPhoto').then((m) => ({ default: m.LabelPhoto })));

type Mode = 'teach' | 'test';

const CARD = 'rounded-xl border border-line bg-panel p-3.5';
const BTN = 'rounded-lg border border-line-strong px-3 py-2 text-[0.85rem] font-semibold';
const PRIMARY = 'rounded-lg bg-brass px-3 py-2 text-[0.85rem] font-semibold text-brass-ink';

function percent(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value * 100)}%`;
}

const RULE_WORDS: Record<string, string> = {
  threshold: 'a cut on the engine’s confidence',
  weights: 'the four scores, re-weighed',
  image: 'the four scores plus the print’s fine detail',
};

function verdictWord(verdict: string | null): string {
  if (verdict === 'AUTHENTIC') return 'Genuine';
  if (verdict === null) return 'Not judged yet';
  return 'Could not verify';
}

export function Calibrate() {
  const [passcode, setPasscode] = useState<string | null>(storedPasscode());
  const [entered, setEntered] = useState('');
  const [summary, setSummary] = useState<CalibrationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  /** How the photo in hand was taken: kept with it, so the bench can be split by capture path. */
  const [captureNote, setCaptureNote] = useState('');
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [checked, setChecked] = useState<CheckOutcome | null>(null);
  const [mode, setMode] = useState<Mode>('teach');
  const [standsOpen, setStandsOpen] = useState(false);
  const standsId = useId();
  const [camera, setCamera] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const [bench, setBench] = useState<BenchSetting>(storedBenchSetting);
  const [benchSummary, setBenchSummary] = useState<BenchSummary | null>(null);

  function changeBench(next: BenchSetting) {
    setBench(next);
    setStoredBenchSetting(next);
  }

  async function loadBench() {
    try {
      setBenchSummary(await fetchBench());
    } catch {
      // The bench summary is extra; the rest of the page works without it.
      setBenchSummary(null);
    }
  }

  async function load(code?: string) {
    try {
      setSummary(await fetchSummary(code));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
      if (err instanceof CalibrationError && err.status === 401) {
        setStoredPasscode(null);
        setPasscode(null);
      }
    }
  }

  useEffect(() => {
    if (passcode) {
      void load(passcode);
      void loadBench();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [passcode]);

  useEffect(() => {
    if (!photo) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  async function unlock(event: FormEvent) {
    event.preventDefault();
    const code = entered.trim();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      // Check the code before opening, so a wrong one doesn't flash the section open.
      setSummary(await fetchSummary(code));
      setStoredPasscode(code);
      setPasscode(code);
      setEntered('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That passcode was not accepted.');
    } finally {
      setBusy(false);
    }
  }

  function takePhoto(file: Blob | null) {
    setOutcome(null);
    setChecked(null);
    setCamera(false);
    setCaptureNote(takeCaptureNote());
    setPhoto(file);
    if (file && mode === 'test') void test(file);
  }

  /** A photo from this page's file button, found, judged and cut as the shopper's scanner does it. */
  async function takeFile(file: File) {
    setError(null);
    const prepared = await prepareLabelPhoto(file, { otherwise: 'whole' });
    if (prepared.kind === 'retake') {
      setError(prepared.hint);
      return;
    }
    noteCapture('path=app');
    takePhoto(prepared.photo);
  }

  async function test(file: Blob) {
    setBusy(true);
    setError(null);
    try {
      setChecked(await checkScan(file));
      setPhoto(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That scan could not be checked.');
    } finally {
      setBusy(false);
    }
  }

  async function measureAll() {
    setBusy(true);
    setError(null);
    try {
      let remaining = 1;
      while (remaining > 0) {
        const result = await measureStored(5);
        remaining = result.remaining;
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Measuring failed.');
    } finally {
      setBusy(false);
    }
  }

  async function recalibrate() {
    setBusy(true);
    setError(null);
    try {
      await calibrateNow();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Calibration failed.');
    } finally {
      setBusy(false);
    }
  }

  async function label(truth: Truth) {
    if (!photo) return;
    setBusy(true);
    setError(null);
    try {
      const result = await submitScan(photo, truth, '', { ...bench, phone: bench.phone.trim() || phoneName() }, captureNote);
      setOutcome(result);
      setPhoto(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That scan could not be added.');
      // 422: kept as a bench photo though the engine couldn't read it. Leaving it here invited a second
      // tap, which stored the same photo again.
      if (err instanceof CalibrationError && err.status === 422) setPhoto(null);
    } finally {
      // Every bench photo is kept, even one the engine refused, so the bench counts change either way.
      void loadBench();
      setBusy(false);
    }
  }

  if (!passcode) {
    return (
      <div className="space-y-3.5">
        <header>
          <h1 className="text-[1.15rem] font-semibold">Calibration</h1>
          <p className="mt-1 text-[0.8rem] text-muted">
            A testing area, separate from normal scanning. Enter the calibration passcode to open it.
          </p>
        </header>
        <form className={`${CARD} space-y-2.5`} onSubmit={(e) => void unlock(e)}>
          <label className="block text-[0.8rem] font-semibold" htmlFor="calib-code">
            Calibration passcode
          </label>
          <input
            id="calib-code"
            type="password"
            className="w-full rounded-lg border border-line-strong px-3 py-2"
            value={entered}
            onChange={(e) => setEntered(e.target.value)}
            autoComplete="off"
          />
          {error ? <p className="text-[0.8rem] text-bad-ink">{error}</p> : null}
          <button type="submit" className={`${PRIMARY} w-full`} disabled={busy || !entered.trim()}>
            {busy ? 'Checking…' : 'Open calibration'}
          </button>
        </form>
        <Link to="/" className="block text-center text-[0.8rem] underline">
          Back to scanning
        </Link>
      </div>
    );
  }

  const model = summary?.model;
  return (
    <div className="space-y-3.5">
      <header>
        <h1 className="text-[1.15rem] font-semibold">Calibration</h1>
        <p className="mt-1 text-[0.8rem] text-muted">
          Scan known labels and say which they are. These scans are kept apart and never change how a shopper's scan is judged.
        </p>
      </header>

      <section className={`${CARD} flex items-center justify-between gap-3`}>
        <span className="text-[0.8rem]">
          Check a label's seal band as well as its pattern. Kept separate from everything here.
        </span>
        <Link to="/calibrate/seal" className={`${BTN} flex-none`}>
          Seal check
        </Link>
      </section>

      {isCalibratedDemo() ? (
        <section className={`${CARD} flex items-center justify-between gap-3`}>
          <span className="text-[0.8rem]">
            The scanner is answering from your calibration.
          </span>
          <button
            type="button"
            className={`${BTN} flex-none`}
            onClick={() => {
              setCalibratedDemo(false);
              window.location.assign(import.meta.env.BASE_URL);
            }}
          >
            Back to the normal scanner
          </button>
        </section>
      ) : null}

      {error ? <p className={`${CARD} text-[0.8rem] text-bad-ink`}>{error}</p> : null}

      <PhoneCheck className={CARD} />

      {/* Folded shut by default. The headline and the count stay visible, and the figures and
          the buttons only appear when asked for — so nothing grows under a finger, and
          "Calibrate from these scans" cannot be reached by an accidental tap at all. */}
      <section className={CARD}>
        <button
          type="button"
          className="flex w-full items-center gap-3 text-left"
          aria-expanded={standsOpen}
          aria-controls={standsId}
          onClick={() => setStandsOpen((open) => !open)}
        >
          <span className="flex-1">
            <span className="block text-[0.9rem] font-semibold">Where calibration stands</span>
            <span className="mt-1.5 block text-[0.8rem] text-muted">
              {model
                ? `${model.originals} original${model.originals === 1 ? '' : 's'} · ${model.counterfeits} counterfeit${
                    model.counterfeits === 1 ? '' : 's'
                  }`
                : 'Loading…'}
            </span>
          </span>
          <ChevronDown
            size={18}
            aria-hidden="true"
            className={cx('flex-none transition-transform', standsOpen && 'rotate-180')}
          />
        </button>
        <div id={standsId} hidden={!standsOpen}>
        {model ? (
          <>
            {model.ready ? (
              <dl className="mt-2 grid grid-cols-2 gap-2 text-[0.8rem]">
                <div>
                  <dt className="text-muted">Engine as it is</dt>
                  <dd className="text-[1.05rem] font-semibold">{percent(model.engine_accuracy)}</dd>
                </div>
                <div>
                  <dt className="text-muted">With calibration</dt>
                  <dd className="text-[1.05rem] font-semibold text-ok-ink">{percent(model.calibrated_accuracy)}</dd>
                </div>
              </dl>
            ) : (
              <p className="mt-1.5 text-[0.8rem] text-muted">
                {model.reason ??
                  `${model.needs} more scan${model.needs === 1 ? '' : 's'} needed before anything can be fitted — at least five of each.`}
              </p>
            )}
            {model.ready ? (
              <p className="mt-2 text-[0.8rem]">
                Using <b>{RULE_WORDS[model.kind] ?? model.kind}</b>
                {model.options ? (
                  <>
                    {' '}
                    <span className="text-muted">
                      (
                      {Object.entries(model.options)
                        .map(([name, score]) => `${name} ${Math.round(score * 100)}%`)
                        .join(', ')}
                      )
                    </span>
                  </>
                ) : null}
              </p>
            ) : null}
            <p className="mt-2 text-[0.72rem] text-muted">
              Accuracy holds out one physical label at a time{model.items ? ` (${model.items} so far)` : ''}, so several photos of the
              same label can't flatter it.
            </p>
            {model.unmeasured ? (
              <button type="button" className={`${BTN} mt-2.5 w-full`} disabled={busy} onClick={() => void measureAll()}>
                {busy ? 'Measuring…' : `Measure print detail on ${model.unmeasured} older scan${model.unmeasured === 1 ? '' : 's'}`}
              </button>
            ) : null}
            <button type="button" className={`${BTN} mt-2.5 w-full`} disabled={busy} onClick={() => void recalibrate()}>
              {busy ? 'Calibrating…' : 'Calibrate from these scans'}
            </button>
          </>
        ) : (
          <p className="mt-1.5 text-[0.8rem] text-muted">Loading…</p>
        )}
        </div>
      </section>

      <section className={CARD}>
        <div className="flex gap-2" role="group" aria-label="What this scan is for">
          <button
            type="button"
            className={`${BTN} flex-1 ${mode === 'teach' ? 'bg-brass text-brass-ink' : ''}`}
            aria-pressed={mode === 'teach'}
            onClick={() => {
              setMode('teach');
              takePhoto(null);
            }}
          >
            Teach
          </button>
          <button
            type="button"
            className={`${BTN} flex-1 ${mode === 'test' ? 'bg-brass text-brass-ink' : ''}`}
            aria-pressed={mode === 'test'}
            onClick={() => {
              setMode('test');
              takePhoto(null);
            }}
          >
            Test
          </button>
        </div>
        <h2 className="mt-3 text-[0.9rem] font-semibold">{mode === 'teach' ? 'Add a labelled scan' : 'Check a label'}</h2>
        <p className="mt-1 text-[0.8rem] text-muted">
          {mode === 'teach'
            ? "Scan a label you know, then say which it is. These teach the calibration."
            : 'Scan any label and see what the calibrated rule says. Test scans never join the calibration data.'}
        </p>
        <button
          type="button"
          className={`${PRIMARY} mt-2.5 w-full`}
          onClick={() => {
            setCalibratedDemo(true);
            // Under /shop/ on the server: a plain /scan is another site's page, and the test mode stayed on unseen.
            window.location.assign(`${import.meta.env.BASE_URL}scan`);
          }}
        >
          Open the calibrated scanner
        </button>
        <p className="mt-1.5 text-[0.72rem] text-muted">
          The shopper's scanner with the same copy checks, but your calibration judges the pattern. Nothing scanned there is
          recorded or added to the calibration data.
        </p>
        {camera ? (
          <div className="mt-3">
            <Suspense fallback={<p className="text-[0.8rem] text-muted">Starting the camera…</p>}>
              <LabelPhoto onCapture={(blob) => takePhoto(blob)} />
            </Suspense>
            <button type="button" className={`${BTN} mt-2 w-full`} onClick={() => setCamera(false)}>
              Close camera
            </button>
          </div>
        ) : (
          <button type="button" className={`${PRIMARY} mt-2.5 w-full`} onClick={() => setCamera(true)}>
            Open camera
          </button>
        )}
        <label htmlFor="calib-photo" className="mt-3 block text-[0.8rem] font-semibold">
          Photo of the label
        </label>
        <input
          ref={fileRef}
          id="calib-photo"
          type="file"
          accept="image/*"
          capture="environment"
          className="mt-2 w-full text-[0.8rem]"
          onChange={(e) => {
            const file = e.target.files?.[0] ?? null;
            e.target.value = '';
            if (file) void takeFile(file);
          }}
        />
        {preview && mode === 'teach' ? (
          <div className="mt-3 space-y-2.5">
            <img src={preview} alt="The label you just photographed" className="max-h-52 w-full rounded-lg object-contain" />
            <div className="grid grid-cols-2 gap-2">
              <label className="block text-[0.75rem] font-semibold">
                Phone
                <input
                  className="mt-1 w-full rounded-lg border border-line-strong px-2.5 py-1.5 font-normal"
                  value={bench.phone}
                  maxLength={40}
                  placeholder="e.g. Android main camera"
                  onChange={(e) => changeBench({ ...bench, phone: e.target.value })}
                />
              </label>
              <label className="block text-[0.75rem] font-semibold">
                Light
                <input
                  className="mt-1 w-full rounded-lg border border-line-strong px-2.5 py-1.5 font-normal"
                  value={bench.light}
                  maxLength={40}
                  placeholder="e.g. daylight, warm indoor"
                  onChange={(e) => changeBench({ ...bench, light: e.target.value })}
                />
              </label>
            </div>
            <p className="text-[0.85rem] font-semibold">What is this label?</p>
            <div className="grid grid-cols-2 gap-2">
              {BENCH_TRUTHS.map(({ truth, label: words }) => (
                <button key={truth} type="button" className={BTN} disabled={busy} onClick={() => void label(truth)}>
                  {busy ? 'Checking…' : words}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {busy && mode === 'test' ? <p className="mt-3 text-[0.8rem] text-muted">Checking…</p> : null}
      </section>

      {checked ? (
        <section className={CARD} aria-live="polite" aria-label="Test scan result">
          {/* The verdict, shown the way a shopper sees it, but decided by the calibrated rule. */}
          <div className="text-center">
            <span
              className={`mx-auto grid h-14 w-14 place-items-center rounded-full text-[1.6rem] ${
                (checked.calibrated.verdict ?? checked.engine.verdict) === 'AUTHENTIC' ? 'bg-ok-bg text-ok-ink' : 'bg-bad-bg text-bad-ink'
              }`}
              aria-hidden="true"
            >
              {(checked.calibrated.verdict ?? checked.engine.verdict) === 'AUTHENTIC' ? '✓' : '!'}
            </span>
            <h2
              className={`mt-2 text-[1.05rem] font-semibold ${
                (checked.calibrated.verdict ?? checked.engine.verdict) === 'AUTHENTIC' ? 'text-ok-ink' : 'text-bad-ink'
              }`}
            >
              {verdictWord(checked.calibrated.verdict ?? checked.engine.verdict)}
            </h2>
            <p className="mt-0.5 text-[0.75rem] text-muted">
              {checked.calibrated.verdict === null ? "the engine's own answer — nothing calibrated yet" : 'decided by your calibration'}
            </p>
          </div>
          <h3 className="mt-3 text-[0.8rem] font-semibold">Test scan</h3>
          <dl className="mt-2 space-y-1.5 text-[0.8rem]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Calibration says</dt>
              <dd className="font-semibold">
                {verdictWord(checked.calibrated.verdict)}
                {checked.calibrated.verdict === null ? '' : ` (${checked.calibrated.score ?? '—'})`}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Engine would say</dt>
              <dd>
                {verdictWord(checked.engine.verdict)} ({checked.engine.confidence?.toFixed(3) ?? '—'})
              </dd>
            </div>
            {checked.serial ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Label</dt>
                <dd className="font-mono">{checked.serial}</dd>
              </div>
            ) : null}
          </dl>
          {checked.calibrated.verdict === null ? (
            <p className="mt-2 text-[0.72rem] text-muted">
              Nothing is calibrated yet, so only the engine's own answer is shown. Add at least five originals and five
              counterfeits under Teach, then press Calibrate.
            </p>
          ) : null}
        </section>
      ) : null}

      {outcome ? (
        <section className={CARD} aria-live="polite">
          <h2 className="text-[0.9rem] font-semibold">
            Last scan · you said {truthWord(outcome.scan.truth_type ?? outcome.scan.truth).toLowerCase()}
          </h2>
          <dl className="mt-2 space-y-1.5 text-[0.8rem]">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Engine said</dt>
              <dd>
                {verdictWord(outcome.engine.verdict)} ({outcome.engine.confidence?.toFixed(3) ?? '—'}){' '}
                <span className={outcome.engine.correct ? 'text-ok-ink' : 'text-bad-ink'}>
                  {outcome.engine.correct ? '✓' : '✗'}
                </span>
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Calibration said</dt>
              <dd>
                {verdictWord(outcome.calibrated.verdict)}{' '}
                {outcome.calibrated.correct === null ? (
                  <span className="text-muted">(not fitted yet)</span>
                ) : (
                  <span className={outcome.calibrated.correct ? 'text-ok-ink' : 'text-bad-ink'}>
                    {outcome.calibrated.correct ? '✓' : '✗'}
                  </span>
                )}
              </dd>
            </div>
            {outcome.scan.serial ? (
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Label</dt>
                <dd className="font-mono">{outcome.scan.serial}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      ) : null}

      {benchSummary && benchSummary.total > 0 ? (
        <section className={CARD} aria-label="Bench so far">
          <h2 className="text-[0.9rem] font-semibold">Bench so far · {benchSummary.total} photos</h2>
          <p className="mt-1 text-[0.72rem] text-muted">
            Every photo is kept, including ones the engine refused. Score and pattern blur are the median, with the lowest and
            highest in brackets.
          </p>
          <ul className="mt-2 divide-y divide-line text-[0.8rem]">
            {BENCH_TRUTHS.map(({ truth, label: words }) => {
              const group = benchSummary.by_truth[truth];
              if (!group) return null;
              const passed = group.kinds.pass ?? 0;
              const score = group.measures.score;
              const blur = group.measures.pattern_blur_blocks;
              const reasons = Object.entries(group.reasons)
                .sort((a, b) => b[1] - a[1])
                .map(([code, n]) => `${code.replace(/_/g, ' ')} ${n}`)
                .join(', ');
              return (
                <li key={truth} className="py-2">
                  <b>{words}</b> · {group.photos} photo{group.photos === 1 ? '' : 's'}, {group.labels} label
                  {group.labels === 1 ? '' : 's'} · passed {passed}
                  {score ? (
                    <span className="block text-muted">
                      score {score.median} ({score.min}–{score.max})
                      {blur ? ` · blur ${blur.median} (${blur.min}–${blur.max})` : ''}
                    </span>
                  ) : null}
                  {reasons ? <span className="block text-muted">{reasons}</span> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {summary && summary.scans.length > 0 ? (
        <section className={CARD}>
          <h2 className="text-[0.9rem] font-semibold">Recent calibration scans</h2>
          <ul className="mt-2 divide-y divide-line text-[0.8rem]">
            {summary.scans.map((scan) => (
              <li key={scan.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <b>{truthWord(scan.truth_type ?? scan.truth)}</b> · engine {verdictWord(scan.engine_verdict).toLowerCase()}
                  {scan.confidence !== null ? ` (${scan.confidence.toFixed(3)})` : ''}
                </span>
                <button
                  type="button"
                  className="text-[0.75rem] underline"
                  onClick={async () => {
                    await removeScan(scan.id);
                    await load();
                  }}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <PublishPanel />

      <div className="flex items-center justify-between gap-3">
        <Link to="/" className="text-[0.8rem] underline">
          Back to scanning
        </Link>
        <button
          type="button"
          className="text-[0.8rem] text-bad-ink underline"
          onClick={async () => {
            if (!window.confirm('Delete every calibration scan and start again? Normal scanning is unaffected.')) return;
            await resetCalibration();
            setOutcome(null);
            await load();
          }}
        >
          Start again
        </button>
      </div>
    </div>
  );
}
