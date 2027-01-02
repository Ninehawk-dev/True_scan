import { useCallback, useState } from 'react';
import { captureMode, preferPhoneCamera, type LiveProblem } from '../lib/capturePath';
import { isIPhone, isPhone } from '../lib/phoneCamera';
import type { RetakeHint } from '../lib/retakes';
import { LabelCapture } from './LabelCapture';
import { LiveHelp } from './LiveHelp';
import { PhoneCamera } from './PhoneCamera';

interface LabelPhotoProps {
  onCapture: (photo: Blob) => void;
  /** Set when the last photo of this scan was sent back: what to change this time. */
  retake?: RetakeHint | null;
}

const WHY: Record<LiveProblem, string> = {
  denied: 'The camera is blocked for this page.',
  no_camera: "The scanner can't run in this browser.",
  no_focus: "The scanner can't focus on this phone.",
  still_failed: "The scanner couldn't take the photo.",
  busy: "The scanner couldn't start.",
};

/**
 * Photographs a SecureCode the way this phone does it best: a live scanner, or the phone's own camera.
 * Only one of the two is ever on the screen. When the scanner turns out not to work here, the whole
 * screen becomes the other one, and stays so for the visit. An iPhone has the live scanner only: when that
 * can't start, the screen says what to do about it.
 */
export function LabelPhoto({ onCapture, retake }: LabelPhotoProps) {
  const [mode, setMode] = useState(captureMode);
  const [notice, setNotice] = useState<string>();
  const [stopped, setStopped] = useState<LiveProblem | null>(null);

  const onUnavailable = useCallback((problem: LiveProblem) => {
    if (isIPhone()) {
      setStopped(problem);
      return;
    }
    if (problem !== 'busy') preferPhoneCamera();
    setNotice(`${WHY[problem]} ${isPhone() ? "Take the photo with your phone's own camera instead." : 'Choose a photo of the SecureCode instead.'}`);
    setMode('camera');
  }, []);

  /** Safari asks about the camera again only on a page that was loaded again. */
  const tryAgain = () => (stopped === 'denied' ? window.location.reload() : setStopped(null));

  if (stopped) return <LiveHelp problem={stopped} onRetry={tryAgain} />;
  return mode === 'camera' ? (
    <PhoneCamera onCapture={onCapture} retake={retake} notice={notice} />
  ) : (
    <LabelCapture onCapture={onCapture} onUnavailable={onUnavailable} retake={retake} />
  );
}
