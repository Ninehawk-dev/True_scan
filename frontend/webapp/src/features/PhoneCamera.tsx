import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { noteCapture } from '../lib/captureNote';
import { prepareLabelPhoto } from '../lib/labelCrop';
import { isPhone, onPhonePhoto, openPhoneCamera, photoWasLost } from '../lib/phoneCamera';
import type { RetakeHint } from '../lib/retakes';
import { RetakeNote } from './RetakeNote';
import { ScanReticle } from './ScanReticle';

interface PhoneCameraProps {
  /** Called with the photo to verify, cut to the SecureCode. */
  onCapture: (photo: Blob) => void;
  /** Set when the last photo of this scan was sent back: what to change this time. */
  retake?: RetakeHint | null;
  /** Why this screen took the live scanner's place, when it did. */
  notice?: string;
}

const TIPS = [
  'Keep the SecureCode small in the middle, as shown. No need to go closer.',
  'Tap it on the screen to focus, then hold still.',
  'Use good light, with no shadow from your hand or phone.',
];
const LOST = "The last photo didn't reach this page. Please take it again.";

/** The scan page where the phone's own camera takes the photo: one big button, and how the photo should look. */
export function PhoneCamera({ onCapture, retake, notice }: PhoneCameraProps) {
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(() => (photoWasLost() ? LOST : null));
  const [phone] = useState(isPhone);
  const onCaptureRef = useRef(onCapture);
  const shown = useRef(false);

  useEffect(() => {
    onCaptureRef.current = onCapture;
  });

  useEffect(() => {
    shown.current = true;
    const stop = onPhonePhoto((photo) => {
      setChecking(true);
      setProblem(null);
      noteCapture(isPhone() ? 'path=app' : 'path=upload');
      void prepareLabelPhoto(photo, { otherwise: 'whole' }).then((prepared) => {
        // The shopper left while the photo was being read: it must not pull them back.
        if (!shown.current) return;
        if (prepared.kind === 'photo') {
          onCaptureRef.current(prepared.photo);
          return;
        }
        setProblem(prepared.hint);
        setChecking(false);
      });
    });
    return () => {
      shown.current = false;
      stop();
    };
  }, []);

  const open = phone ? 'Open the camera' : 'Choose a photo';
  return (
    <div>
      {notice && !problem && (
        <p role="note" className="mb-3 text-[0.84rem] text-ink">
          {notice}
        </p>
      )}
      {retake && <RetakeNote hint={retake} />}
      <button
        type="button"
        onClick={openPhoneCamera}
        disabled={checking}
        className="flex w-full flex-col items-center gap-5 rounded-2xl bg-shade px-5 py-6 text-white"
      >
        {/* A phone's picture with the SecureCode at the size that reads best: about a sixth of the width. */}
        <span aria-hidden="true" className="relative grid h-52 w-40 place-items-center rounded-xl border-2 border-white/40">
          <ScanReticle className="grid h-12 w-12 place-items-center">
            <span className="grid h-7 w-7 grid-cols-[2fr_1fr] grid-rows-[1fr_2fr] gap-0.5">
              <span className="bg-white/60" />
              <span className="bg-white" />
              <span className="bg-white" />
              <span className="bg-white/60" />
            </span>
          </ScanReticle>
        </span>
        <span className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-brass px-4 py-3.5 text-[0.95rem] font-semibold text-brass-ink">
          <Camera size={18} aria-hidden="true" />
          {checking ? 'Checking the photo…' : problem && phone ? 'Take it again' : open}
        </span>
      </button>
      <p role="status" className="mt-3 text-center text-[0.9rem] font-semibold text-ink empty:hidden">
        {problem}
      </p>
      {!retake && (
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.8rem] text-muted">
          {TIPS.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
