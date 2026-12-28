/**
 * The seal bench's camera, which does both halves of the scan without ever closing.
 *
 * It looks and works like the scanner's own capture — same stage, same flashlight, same
 * shutter — but it is a separate component on purpose. The shared one takes a still and
 * stops its tracks, which is right for a scanner that is finished at that point and wrong
 * here: the seal is read from the live preview straight after the photo, and reopening the
 * camera in between would put a black frame and a second of fumbling between the two halves
 * of one continuous action.
 *
 * Both halves are read from a photograph rather than from the live preview. A still is the
 * better picture by a distance — taken deliberately, held steady, with the phone's own focus
 * and exposure settled — and on a band whose thinnest bar is three tenths of a millimetre
 * that difference decides whether there is anything to measure. The preview is for aiming
 * only; nothing is read until the shutter goes.
 *
 * Either half will equally take a photograph from the library, for a label that will not sit
 * still for the camera or a pack that has already been photographed elsewhere.
 *
 * The only thing that changes between the two halves is the shape you are asked to fill: a
 * square for the SecureCode, then the seal band's own outline, taken from the artwork so it
 * is the real band's proportions rather than a generic strip.
 */
import { Camera, CameraOff, Flashlight, FlashlightOff, ImageUp } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { ScanReticle } from '../ScanReticle';
import { cx } from '../../lib/cx';
import { useStripCamera } from './useStripCamera';

const TOOL_BUTTON =
  'grid h-[46px] w-[46px] place-items-center rounded-full border border-line-strong bg-panel text-ink '
  + 'hover:border-ink disabled:cursor-not-allowed disabled:opacity-40';

export interface BandGuide {
  /** Width over height. Below 1 the band runs up the label rather than across it. */
  aspect: number;
  orientation: 'horizontal' | 'vertical';
}

export interface SealCameraProps {
  /** Which half of the scan is running: aiming at the code, or reading the band. */
  mode: 'code' | 'band' | 'waiting';
  guide?: BandGuide | null;
  hint: string;
  /** 0 to 1, shown along the top of the stage. */
  progress?: number;
  onCapture(photo: Blob): void;
  onCameraError?(message: string): void;
  /** Offered when the live camera will not do it: read a photograph instead. */
  onPhoto?(photos: File[]): void;
}

/** The outline to fill, as a share of the square stage. */
function guideBox(guide: BandGuide | null | undefined) {
  const aspect = guide && guide.aspect > 0 ? guide.aspect : 6;
  const span = 0.86;
  return aspect >= 1
    ? { width: `${span * 100}%`, height: `${(span / aspect) * 100}%` }
    : { width: `${span * aspect * 100}%`, height: `${span * 100}%` };
}

export function SealCamera({ mode, guide, hint, progress = 0, onCapture, onCameraError, onPhoto }: SealCameraProps) {
  const camera = useStripCamera();
  const { start, status, error } = camera;
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void start();
  }, [start]);

  useEffect(() => {
    if (error && onCameraError) onCameraError(error);
  }, [error, onCameraError]);

  const blocked = status === 'denied' || status === 'failed';

  return (
    <div>
      {/* The SecureCode is square and the band is a long strip, so the stage follows suit:
          a square to aim the code, then wide, so the band can fill the sensor's long side
          instead of most of it being cropped away unseen. */}
      <div
        className={cx('relative grid w-full place-items-center overflow-hidden rounded-2xl bg-shade',
          mode === 'code' ? 'aspect-square' : 'aspect-[4/3]')}
      >
        <video
          ref={camera.videoRef}
          muted
          playsInline
          aria-label="Camera preview"
          className={cx('absolute inset-0 h-full w-full object-cover',
            (status === 'starting' || blocked) && 'invisible')}
        />
        {blocked ? (
          <div role="alert" className="relative flex max-w-[270px] flex-col items-center gap-3 px-4 text-center text-white">
            <CameraOff size={32} aria-hidden="true" />
            <p className="text-[0.95rem] font-semibold">
              {status === 'denied' ? 'Camera access is blocked' : 'Camera unavailable'}
            </p>
            <p className="text-[0.78rem] text-muted">{error}</p>
          </div>
        ) : (
          <>
            {mode === 'code' ? (
              <ScanReticle className="h-[72%] w-[72%]" />
            ) : (
              // The shape the label's artwork says this band is: fill it, then take the shot.
              <div
                aria-hidden="true"
                className="absolute rounded border-2 border-white/80"
                style={guideBox(guide)}
              />
            )}
            <div aria-hidden="true" className="absolute inset-x-8 top-4 h-1 overflow-hidden rounded-full bg-white/25">
              <div
                className="h-full rounded-full bg-white transition-[width] duration-200"
                style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 100)}%` }}
              />
            </div>
            <p
              aria-live="polite"
              className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-4 pb-3 pt-8 text-center text-[0.8rem] font-medium text-white"
            >
              {status === 'starting' ? 'Starting camera…' : hint}
            </p>
          </>
        )}
      </div>

      <div className="mt-4 flex items-center justify-center gap-[22px]">
        <button
          type="button"
          onClick={() => void camera.toggleTorch()}
          disabled={!camera.torchAvailable || status !== 'live'}
          aria-pressed={camera.torchAvailable ? camera.torchOn : undefined}
          aria-label="Flashlight"
          title={camera.torchAvailable ? undefined : 'Flashlight not supported on this camera'}
          className={TOOL_BUTTON}
        >
          {camera.torchOn ? <FlashlightOff size={20} aria-hidden="true" /> : <Flashlight size={20} aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => void (async () => {
            const photo = await camera.grabStill();
            if (photo) onCapture(photo);
          })()}
          disabled={mode === 'waiting' || status !== 'live'}
          aria-label={mode === 'band' ? 'Photograph the seal band' : 'Photograph the SecureCode'}
          className={cx(TOOL_BUTTON, 'h-[58px] w-[58px] border-2 border-ink')}
        >
          <Camera size={24} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          disabled={!onPhoto || mode === 'waiting'}
          aria-label={mode === 'band' ? 'Use a photo of the seal band' : 'Use a photo of the SecureCode'}
          title="Use a photo instead of the live camera"
          className={TOOL_BUTTON}
        >
          <ImageUp size={20} aria-hidden="true" />
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = '';
            if (files.length && onPhoto) onPhoto(files);
          }}
        />
      </div>
    </div>
  );
}
