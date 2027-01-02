import { useState } from 'react';
import { cameraControls, canTakeStill, isRealPhoto, openBackCamera, takeStill } from '../lib/capturePath';

interface PhoneCheckProps {
  className?: string;
}

type CheckState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'done'; canScan: boolean; lines: string[] };

async function pictureSize(photo: Blob): Promise<string> {
  try {
    const picture = await createImageBitmap(photo);
    const size = `${picture.width} × ${picture.height}`;
    picture.close();
    return size;
  } catch {
    return 'could not be opened';
  }
}

/** Opens the camera, takes one photo in the page, and says what came back. Nothing is sent anywhere. */
async function checkPhone(): Promise<{ canScan: boolean; lines: string[] }> {
  if (!canTakeStill()) return { canScan: false, lines: ['Photo in the page: not offered by this browser'] };
  const lines = ['Photo in the page: offered by this browser'];
  let stream: MediaStream | null = null;
  try {
    stream = await openBackCamera();
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play().catch(() => undefined);
    const track = stream.getVideoTracks()[0];
    if (!track) return { canScan: false, lines: [...lines, 'Camera: gave no picture'] };
    const { width, height } = track.getSettings();
    const { zoom, torch } = cameraControls(track);
    lines.push(`Video: ${width ?? '?'} × ${height ?? '?'}`);
    lines.push(zoom ? `Zoom: ${zoom.min} to ${zoom.max}` : 'Zoom: not offered', `Torch: ${torch ? 'offered' : 'not offered'}`);
    // The lens focuses and the light settles before the photo, as when scanning.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const startedAt = performance.now();
    let why = '';
    const photo = await takeStill(track, undefined, (reason) => (why = reason));
    const seconds = ((performance.now() - startedAt) / 1000).toFixed(1);
    if (!photo) return { canScan: false, lines: [...lines, `Photo: none came back in ${seconds} s (${why})`] };
    lines.push(`Photo: ${await pictureSize(photo)}, ${Math.round(photo.size / 1024)} KB, in ${seconds} s`);
    if (await isRealPhoto(photo)) return { canScan: true, lines };
    return { canScan: false, lines: [...lines, 'That is too small to read a label from'] };
  } catch (error) {
    return { canScan: false, lines: [...lines, `Camera: did not open (${error instanceof DOMException ? error.name : 'unknown'})`] };
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
  }
}

/** Calibration page: whether this phone's browser can run the live scanner, in one tap. */
export function PhoneCheck({ className }: PhoneCheckProps) {
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' });

  const run = async () => {
    setCheck({ kind: 'running' });
    setCheck({ kind: 'done', ...(await checkPhone()) });
  };

  return (
    <section className={className} aria-label="Check this phone">
      <h2 className="text-[0.9rem] font-semibold">Check this phone</h2>
      <p className="mt-1 text-[0.8rem] text-muted">
        Takes one photo inside this page, to see whether the live scanner can work here. The photo is not kept or sent.
      </p>
      <button
        type="button"
        className="mt-2.5 w-full rounded-lg border border-line-strong px-3 py-2 text-[0.85rem] font-semibold"
        disabled={check.kind === 'running'}
        onClick={() => void run()}
      >
        {check.kind === 'running' ? 'Checking…' : 'Check this phone'}
      </button>
      <div role="status" className="mt-2.5 text-[0.8rem] empty:hidden">
        {check.kind === 'done' && (
          <>
            <p className="font-semibold">
              {check.canScan ? 'The live scanner can take photos here.' : "The live scanner can't take photos here."}
            </p>
            <ul className="mt-1 space-y-0.5 text-muted">
              {check.lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        )}
      </div>
    </section>
  );
}
