import { ImageUp } from 'lucide-react';
import { useId, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { INPUT_CLASS, LABEL_CLASS, SECTION_LABEL_CLASS } from '../components/ui/classes';
import { Placeholder } from '../components/ui/Placeholder';
import { LocationConsent } from '../features/LocationConsent';
import { RetakeNote } from '../features/RetakeNote';
import { SecureCodePicture } from '../features/SecureCodePicture';
import { TopBar } from '../components/ui/TopBar';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useLocationConsent } from '../hooks/useLocationConsent';
import { useStartScan } from '../hooks/useStartScan';
import { useVerificationService } from '../hooks/useVerificationService';
import { noteCapture } from '../lib/captureNote';
import { PHOTO_CODE, setPendingCapture } from '../lib/captureStore';
import { normalizeCode } from '../lib/code';
import { cx } from '../lib/cx';
import { prepareLabelPhoto } from '../lib/labelCrop';
import { startLocationFix } from '../lib/location';
import { lastRetake } from '../lib/retakes';
import { demoCodes } from '../services/verificationService';

export function ManualCode() {
  const service = useVerificationService();
  const photoMode = service.mode === 'photo';
  useDocumentTitle(photoMode ? 'Upload a photo' : 'Enter code');
  const navigate = useNavigate();
  const startScan = useStartScan();
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const consent = useLocationConsent();
  /** The last upload of this scan was sent back: what to change is said where the next one is chosen. */
  const [retake] = useState(lastRetake);

  /** An uploaded photo is found, judged and cut like one from the camera. */
  const upload = async (file: File) => {
    setError(undefined);
    const prepared = await prepareLabelPhoto(file, { otherwise: 'whole' });
    if (prepared.kind === 'retake') {
      setError(prepared.hint);
      return;
    }
    noteCapture('path=upload');
    setPendingCapture(prepared.photo, 'upload');
    if (!consent.skipped) void startLocationFix();
    navigate(`/verify/${PHOTO_CODE}`);
  };

  const verify = (code: string) => navigate(`/verify/${encodeURIComponent(code)}`);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = normalizeCode(value);
    if (!code) {
      setError('Enter the code printed on the pack.');
      return;
    }
    verify(code);
  };

  // Engine-backed: SecureCode labels have no printed code to type, so the
  // fallback for a camera that won't cooperate is uploading a photo.
  if (photoMode && consent.state !== 'ready') {
    return (
      <>
        <TopBar title="Upload a photo" />
        <div className="flex-1 px-[18px] pb-3 pt-[18px]">
          {consent.state === 'ask' || consent.state === 'waiting' || consent.state === 'help' ? (
            <LocationConsent
              state={consent.state}
              failure={consent.failure}
              onAllow={() => void consent.allow()}
              onRetry={() => void consent.retry()}
              onSkip={consent.skip}
            />
          ) : (
            <p role="status" className="text-[0.8rem] text-muted">
              Getting ready…
            </p>
          )}
        </div>
      </>
    );
  }

  if (photoMode) {
    return (
      <>
        <TopBar title="Upload a photo" />
        <div className="flex-1 px-[18px] pb-3 pt-[18px]">
          {retake && <RetakeNote hint={retake} />}
          <div className="mb-4 flex items-center gap-4 rounded-xl border border-line bg-fill-2 p-3">
            <SecureCodePicture
              label="Example of a SecureCode: a wide coloured block, a tall coloured block and a grey square, printed together"
              className="h-[96px] w-[96px] flex-none"
            />
            <p className="text-[0.8rem]">
              Choose a clear, close photo of the SecureCode. It looks like this. Keep all of it in the picture.
            </p>
          </div>
          <label className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-brass px-4 py-3.5 text-[0.95rem] font-semibold text-brass-ink focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ink hover:brightness-95">
            <ImageUp size={18} aria-hidden="true" />
            {retake ? 'Choose another photo' : 'Choose a photo'}
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) void upload(file);
              }}
            />
          </label>
          {error && (
            <p role="alert" className="mt-2 text-center text-[0.84rem] font-semibold text-ink">
              {error}
            </p>
          )}
          <Button variant="ghost" className="mt-2.5" onClick={() => startScan({ sameScan: true })}>
            Use the camera instead
          </Button>
        </div>
      </>
    );
  }

  return (
    <>
      <TopBar title="Enter code manually" />
      <div className="flex-1 px-[18px] pb-3 pt-[18px]">
        <form onSubmit={handleSubmit} noValidate>
          <p id={hintId} className="mb-4 text-[0.72rem] text-muted">
            Find the unique verification code printed on or under the product label / cap.
          </p>
          <label htmlFor={inputId} className={LABEL_CLASS}>
            Verification code
          </label>
          <input
            id={inputId}
            value={value}
            onChange={(event) => {
              setValue(event.target.value);
              setError(undefined);
            }}
            placeholder="e.g. TS-4XK9-2210-QW"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="go"
            aria-invalid={error ? true : undefined}
            aria-describedby={cx(hintId, error && errorId)}
            className={INPUT_CLASS}
          />
          {error && (
            <p id={errorId} className="mt-1.5 text-[0.76rem] text-bad-ink">
              {error}
            </p>
          )}
          <Placeholder caption="Where to find the code (illustration)" className="my-4 h-[110px]" />
          <Button type="submit">Verify code</Button>
        </form>

        <section className="mt-6 border-t border-fill-2 pt-4">
          <h2 className={SECTION_LABEL_CLASS}>Demo codes (mock data)</h2>
          <ul className="flex flex-col gap-1.5">
            {demoCodes.map(({ code, label }) => (
              <li key={code}>
                <button
                  type="button"
                  onClick={() => verify(code)}
                  className="flex w-full items-center justify-between gap-3 rounded-lg border border-line px-3 py-2 text-left text-[0.78rem] hover:border-ink"
                >
                  <span className="font-mono">{code}</span>
                  <span className="text-muted">{label}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
