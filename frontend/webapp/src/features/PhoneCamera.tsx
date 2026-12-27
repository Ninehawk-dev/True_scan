import { Camera } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { noteCapture } from '../lib/captureNote';
import { prepareLabelPhoto } from '../lib/labelCrop';
import { onPhonePhoto, openPhoneCamera } from '../lib/phoneCamera';
import { ScanReticle } from './ScanReticle';

interface PhoneCameraProps {
  /** Called with the photo to verify, cut to the SecureCode. */
  onCapture: (photo: Blob) => void;
}

const TIPS = [
  'Keep the SecureCode small in the middle, as shown. No need to go closer.',
  'Tap it on the screen to focus, then hold still.',
  'Use good light, with no shadow from your hand or phone.',
];

/** The scan page on an iPhone: one big button for the phone's own camera, and how the photo should look. */
export function PhoneCamera({ onCapture }: PhoneCameraProps) {
  const [checking, setChecking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const onCaptureRef = useRef(onCapture);

  useEffect(() => {
    onCaptureRef.current = onCapture;
  });

  useEffect(
    () =>
      onPhonePhoto((photo) => {
        setChecking(true);
        setProblem(null);
        noteCapture('path=app');
        void prepareLabelPhoto(photo, { otherwise: 'whole' }).then((prepared) => {
          if (prepared.kind === 'photo') {
            onCaptureRef.current(prepared.photo);
            return;
          }
          setProblem(prepared.hint);
          setChecking(false);
        });
      }),
    [],
  );

  return (
    <div>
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
          {checking ? 'Checking the photo…' : problem ? 'Take it again' : 'Open the camera'}
        </span>
      </button>
      <p role="status" className="mt-3 text-center text-[0.9rem] font-semibold text-ink empty:hidden">
        {problem}
      </p>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[0.8rem] text-muted">
        {TIPS.map((tip) => (
          <li key={tip}>{tip}</li>
        ))}
      </ul>
    </div>
  );
}
