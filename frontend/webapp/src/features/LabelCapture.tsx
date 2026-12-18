import { Camera, CameraOff, Flashlight, FlashlightOff, ImageUp } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { prepareZXingModule, readBarcodes, type ReadResult } from 'zxing-wasm/reader';
import zxingWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import { Button } from '../components/ui/Button';
import { assessCodes, guideHint, toStagePercent, type CodeGuide, type DetectedCode } from '../lib/codeGuide';
import { assessColourGrids } from '../lib/colourGuide';
import { cx } from '../lib/cx';
import { ScanReticle } from './ScanReticle';

// Capture only happens when both DataMatrix codes of the SecureCode are found at
// a usable size (zxing-cpp, the engine's decoder family), and the frame is also
// bright, steady and sharp for LOCK_MS. The sharpest frame of a burst is uploaded
// after re-checking that the codes are still in it.
const QUALITY = { brightMin: 55, brightMax: 235, overexposedMax: 0.1, sharpMin: 25, motionMax: 6 };
/** Let exposure and focus settle, and give the shopper time to aim, before auto-capture. */
const WARM_UP_MS = 1000;
/** How long every check must pass without a break. Time, not frames: frame rates vary by phone. */
const LOCK_MS = 800;
/** How often to look for the codes, and how long a result counts as current. */
const DETECT_EVERY_MS = 200;
const DETECTION_FRESH_MS = 700;
const BURST = 5;
const ANALYSIS_PX = 180;
const DECODE_PX = 640;
/** The reticle covers this share of the square stage; the upload adds padding around it. */
const RETICLE_SHARE = 0.72;
const CROP_PADDING = 0.2;
const CROP_SHARE = Math.min(RETICLE_SHARE * (1 + CROP_PADDING), 1);

const TOOL_BUTTON =
  'grid h-[46px] w-[46px] place-items-center rounded-full border border-line-strong bg-panel text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40';

type CaptureStatus =
  | { kind: 'starting' }
  | { kind: 'aiming' }
  | { kind: 'capturing' }
  | { kind: 'denied' }
  | { kind: 'unavailable'; reason: string };

type DecoderState = 'loading' | 'ready' | 'failed';

// Served from this site rather than the library's default CDN.
let decoderReady: Promise<unknown> | null = null;
function loadDecoder(): Promise<unknown> {
  decoderReady ??= prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? zxingWasmUrl : prefix + path) },
    fireImmediately: true,
  });
  return decoderReady;
}

async function detectCodes(ctx: CanvasRenderingContext2D): Promise<DetectedCode[]> {
  const image = ctx.getImageData(0, 0, DECODE_PX, DECODE_PX);
  const results: ReadResult[] = await readBarcodes(image, {
    formats: ['DataMatrix'],
    tryHarder: true,
    maxNumberOfSymbols: 4,
  });
  return results
    .filter((result) => result.isValid)
    .map((result) => {
      const { topLeft, topRight, bottomRight, bottomLeft } = result.position;
      return { text: result.text, corners: [topLeft, topRight, bottomRight, bottomLeft] };
    });
}

/** A colour-matrix photo is sent losslessly, at no more than this many pixels per grid cell. */
const COLOUR_CELL_PX_MAX = 14;
const LABEL_CELLS = 762 / 28;

interface FrameAssessment {
  guide: CodeGuide;
  codes: DetectedCode[];
  /** The SecureCode in view is a colour-matrix one (red/green/blue grids, no DataMatrix). */
  colour: boolean;
}

/** Classic SecureCodes are found by their two DataMatrix codes; colour-matrix ones by their grids' colours. */
async function assessFrame(ctx: CanvasRenderingContext2D, cropPx: number): Promise<FrameAssessment> {
  const codes = await detectCodes(ctx).catch(() => []);
  const guide = assessCodes(codes, DECODE_PX, cropPx);
  if (guide.kind !== 'none') return { guide, codes, colour: false };
  const colourGuide = assessColourGrids(ctx.getImageData(0, 0, DECODE_PX, DECODE_PX).data, DECODE_PX, cropPx);
  return { guide: colourGuide, codes, colour: colourGuide.kind !== 'none' };
}

interface FrameReading {
  brightness: number;
  overexposed: number;
  sharpness: number;
  motion: number;
  gray: Float32Array;
}

function readFrame(ctx: CanvasRenderingContext2D, previous: Float32Array | null): FrameReading {
  const size = ANALYSIS_PX;
  const { data } = ctx.getImageData(0, 0, size, size);
  const pixels = size * size;
  const gray = new Float32Array(pixels);
  let sum = 0;
  let over = 0;
  for (let i = 0; i < pixels; i++) {
    const o = i * 4;
    const value = 0.299 * (data[o] ?? 0) + 0.587 * (data[o + 1] ?? 0) + 0.114 * (data[o + 2] ?? 0);
    gray[i] = value;
    sum += value;
    if (value > 245) over++;
  }

  const at = (i: number) => gray[i] ?? 0;
  let lapSum = 0;
  let lapSquares = 0;
  let lapCount = 0;
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      const lap = 4 * at(i) - at(i - 1) - at(i + 1) - at(i - size) - at(i + size);
      lapSum += lap;
      lapSquares += lap * lap;
      lapCount++;
    }
  }

  let motion = 0;
  if (previous && previous.length === pixels) {
    let diff = 0;
    for (let i = 0; i < pixels; i += 3) diff += Math.abs(at(i) - (previous[i] ?? 0));
    motion = diff / (pixels / 3);
  }

  return {
    brightness: sum / pixels,
    overexposed: over / pixels,
    sharpness: lapSquares / lapCount - (lapSum / lapCount) ** 2,
    motion,
    gray,
  };
}

function qualityHint(frame: FrameReading): string | null {
  if (frame.motion > QUALITY.motionMax) return 'Hold steady';
  if (frame.sharpness < QUALITY.sharpMin) return 'Focusing — hold still';
  if (frame.brightness < QUALITY.brightMin) return 'Too dark — find more light';
  if (frame.brightness > QUALITY.brightMax || frame.overexposed > QUALITY.overexposedMax) {
    return 'Glare on the label — tilt it away from the light';
  }
  return null;
}

/** The square of video under the reticle (the stage is square and uses object-cover). */
function cropUnderReticle(video: HTMLVideoElement) {
  const side = Math.min(video.videoWidth, video.videoHeight) * CROP_SHARE;
  return { sx: (video.videoWidth - side) / 2, sy: (video.videoHeight - side) / 2, side };
}

function makeCanvas(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

interface LabelCaptureProps {
  /** Called once with the photo to verify: the sharpest burst frame, or an uploaded file. */
  onCapture: (photo: Blob) => void;
}

/** Photographs the printed SecureCode for the engine, which checks the print itself. */
export function LabelCapture({ onCapture }: LabelCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const aimingRef = useRef(false);
  const resumeRef = useRef<() => void>(() => undefined);
  const decoderRef = useRef<DecoderState>('loading');
  const onCaptureRef = useRef(onCapture);
  const [status, setStatus] = useState<CaptureStatus>({ kind: 'starting' });
  const [decoder, setDecoder] = useState<DecoderState>('loading');
  const [hint, setHint] = useState('Point the camera at the SecureCode');
  const [progress, setProgress] = useState(0);
  const [codes, setCodes] = useState<DetectedCode[]>([]);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  useEffect(() => {
    onCaptureRef.current = onCapture;
  });

  useEffect(() => {
    let active = true;
    loadDecoder().then(
      () => {
        decoderRef.current = 'ready';
        if (active) setDecoder('ready');
      },
      () => {
        decoderRef.current = 'failed';
        if (active) setDecoder('failed');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  /** `manual`: the shopper tapped the shutter, so the photo is sent even if the SecureCode wasn't recognised. */
  const capture = useCallback(async (manual: boolean) => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return;
    aimingRef.current = false;
    setStatus({ kind: 'capturing' });

    const { sx, sy, side } = cropUnderReticle(video);
    const analysis = makeCanvas(ANALYSIS_PX);
    const decode = makeCanvas(DECODE_PX);
    const full = document.createElement('canvas');
    full.width = Math.round(side);
    full.height = Math.round(side);
    const fullCtx = full.getContext('2d');
    if (!analysis.ctx || !decode.ctx || !fullCtx) {
      setStatus({ kind: 'unavailable', reason: "This browser can't capture photos." });
      return;
    }

    // Only the sharpest frame is kept, and only it is encoded: a JPEG per frame froze
    // the screen long enough for the phone to drift off the code before the burst ended.
    let best = 0;
    for (let shot = 0; shot < BURST; shot++) {
      analysis.ctx.drawImage(video, sx, sy, side, side, 0, 0, ANALYSIS_PX, ANALYSIS_PX);
      const { sharpness } = readFrame(analysis.ctx, null);
      if (sharpness > best) {
        best = sharpness;
        fullCtx.drawImage(video, sx, sy, side, side, 0, 0, full.width, full.height);
      }
      await new Promise((resolve) => setTimeout(resolve, 110));
    }
    if (!best) {
      setHint('Camera stalled — hold still and try again');
      resumeRef.current();
      return;
    }

    // Don't auto-upload a frame the engine can't read: the SecureCode must still be in it.
    // A tap on the shutter is the shopper's call, so that photo always goes.
    decode.ctx.drawImage(full, 0, 0, DECODE_PX, DECODE_PX);
    let colour = false;
    let codePx = 0;
    if (decoderRef.current === 'ready') {
      const seen = await assessFrame(decode.ctx, side);
      colour = seen.colour;
      if (seen.guide.kind !== 'none' && seen.guide.kind !== 'partial') codePx = seen.guide.codePx;
      if (!manual && seen.guide.kind !== 'ok') {
        setHint('Moved too soon — hold still until the photo is taken');
        resumeRef.current();
        return;
      }
    }

    // Colour grids go losslessly: JPEG halves colour detail, which is what the grid cells are read by.
    let out = full;
    if (colour && codePx > 0) {
      const scale = Math.min(1, COLOUR_CELL_PX_MAX / (codePx / LABEL_CELLS));
      if (scale < 1) {
        out = document.createElement('canvas');
        out.width = Math.round(full.width * scale);
        out.height = Math.round(full.height * scale);
        out.getContext('2d')?.drawImage(full, 0, 0, out.width, out.height);
      }
    }
    const photo = await new Promise<Blob | null>((resolve) =>
      colour ? out.toBlob(resolve, 'image/png') : out.toBlob(resolve, 'image/jpeg', 0.95),
    );
    if (!photo) {
      setHint("This phone couldn't save the photo — try again");
      resumeRef.current();
      return;
    }
    onCaptureRef.current(photo);
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!window.isSecureContext) {
      setStatus({ kind: 'unavailable', reason: 'The camera needs a secure (HTTPS) connection.' });
      return;
    }
    if (typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      setStatus({ kind: 'unavailable', reason: "This browser can't use the camera." });
      return;
    }

    let cancelled = false;
    let frame = 0;
    let previous: Float32Array | null = null;
    let startedAt = 0;
    let passingSince: number | null = null;
    let shownHint = '';
    let shownProgress = -1;
    let detecting = false;
    let lastDetectAt = 0;
    let guide: CodeGuide = { kind: 'none' };
    let guideAt = 0;
    const analysis = makeCanvas(ANALYSIS_PX);
    const decode = makeCanvas(DECODE_PX);

    const tick = () => {
      if (cancelled || !aimingRef.current) return;
      if (analysis.ctx && decode.ctx && video.readyState >= 2 && video.videoWidth) {
        const now = performance.now();
        const { sx, sy, side } = cropUnderReticle(video);
        analysis.ctx.drawImage(video, sx, sy, side, side, 0, 0, ANALYSIS_PX, ANALYSIS_PX);
        const reading = readFrame(analysis.ctx, previous);
        previous = reading.gray;

        if (decoderRef.current === 'ready' && !detecting && now - lastDetectAt >= DETECT_EVERY_MS) {
          detecting = true;
          lastDetectAt = now;
          decode.ctx.drawImage(video, sx, sy, side, side, 0, 0, DECODE_PX, DECODE_PX);
          assessFrame(decode.ctx, side)
            .then((seen) => {
              if (cancelled) return;
              guide = seen.guide;
              guideAt = performance.now();
              setCodes(seen.codes);
            })
            .catch(() => undefined)
            .finally(() => {
              detecting = false;
            });
        }

        const decoderState = decoderRef.current;
        const guideCurrent = now - guideAt <= DETECTION_FRESH_MS;
        let problem: string | null;
        if (decoderState === 'loading') problem = 'Loading the scanner…';
        else if (decoderState === 'failed') problem = null;
        else problem = guideCurrent && guide.kind === 'ok' ? null : guideHint(guideCurrent ? guide : { kind: 'none' });
        problem ??= qualityHint(reading);

        if (problem) passingSince = null;
        else passingSince ??= now;
        const held = passingSince === null ? 0 : now - passingSince;
        const autoCapture = decoderState === 'ready';

        // Only re-render when the visible hint or progress step changes, not every frame.
        const nextHint = problem ?? (autoCapture ? 'Hold steady — capturing' : 'Tap the shutter to take the photo');
        const nextProgress = autoCapture ? Math.min(Math.round((held / LOCK_MS) * 10) / 10, 1) : 0;
        if (nextHint !== shownHint) setHint((shownHint = nextHint));
        if (nextProgress !== shownProgress) setProgress((shownProgress = nextProgress));
        if (autoCapture && held >= LOCK_MS && now - startedAt >= WARM_UP_MS) {
          void capture(false);
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    };

    resumeRef.current = () => {
      if (cancelled) return;
      passingSince = null;
      aimingRef.current = true;
      setStatus({ kind: 'aiming' });
      frame = requestAnimationFrame(tick);
    };

    // Deferred a tick so React's dev double-mount doesn't open two camera streams.
    const timer = window.setTimeout(() => {
      navigator.mediaDevices
        .getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
          audio: false,
        })
        .then(async (stream) => {
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          streamRef.current = stream;
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          const track = stream.getVideoTracks()[0];
          const capabilities = track && typeof track.getCapabilities === 'function' ? track.getCapabilities() : undefined;
          setTorchAvailable(Boolean(capabilities && 'torch' in capabilities));
          aimingRef.current = true;
          startedAt = performance.now();
          setStatus({ kind: 'aiming' });
          frame = requestAnimationFrame(tick);
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const name = error instanceof DOMException ? error.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') setStatus({ kind: 'denied' });
          else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
            setStatus({ kind: 'unavailable', reason: 'No camera was found on this device.' });
          } else setStatus({ kind: 'unavailable', reason: "The camera couldn't be started." });
        });
    }, 0);

    return () => {
      cancelled = true;
      aimingRef.current = false;
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [capture]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const constraint: MediaTrackConstraintSet & { torch: boolean } = { torch: !torchOn };
    try {
      await track.applyConstraints({ advanced: [constraint] });
      setTorchOn(!torchOn);
    } catch {
      setTorchAvailable(false);
    }
  };

  const blocked = status.kind === 'denied' || status.kind === 'unavailable';
  const toStage = (value: number) => toStagePercent(value, DECODE_PX, CROP_SHARE);

  return (
    <div>
      <div className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-2xl bg-shade">
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label="Camera preview"
          className={cx('absolute inset-0 h-full w-full object-cover', (status.kind === 'starting' || blocked) && 'invisible')}
        />
        {blocked ? (
          <div role="alert" className="relative flex max-w-[270px] flex-col items-center gap-3 px-4 text-center text-white">
            <CameraOff size={32} aria-hidden="true" />
            <p className="text-[0.95rem] font-semibold">
              {status.kind === 'denied' ? 'Camera access is blocked' : 'Camera unavailable'}
            </p>
            <p className="text-[0.78rem] text-line">
              {status.kind === 'denied'
                ? 'Allow camera access in your browser settings, or upload a photo of the SecureCode.'
                : `${status.reason} You can upload a photo of the SecureCode instead.`}
            </p>
            <Button variant="ghost" onClick={() => fileInputRef.current?.click()}>
              <ImageUp size={18} aria-hidden="true" />
              Upload a photo
            </Button>
          </div>
        ) : (
          <>
            <ScanReticle className="h-[72%] w-[72%]" />
            {status.kind === 'aiming' && codes.length > 0 && (
              <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                {codes.map((code) => (
                  <polygon
                    key={code.text}
                    points={code.corners.map((point) => `${toStage(point.x)},${toStage(point.y)}`).join(' ')}
                    fill="none"
                    stroke="white"
                    strokeWidth={2}
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
            )}
            <div aria-hidden="true" className="absolute inset-x-8 top-4 h-1 overflow-hidden rounded-full bg-white/25">
              <div className="h-full rounded-full bg-white" style={{ width: `${Math.round(progress * 100)}%` }} />
            </div>
            <p
              aria-live="polite"
              className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-4 pb-3 pt-8 text-center text-[0.8rem] font-medium text-white"
            >
              {status.kind === 'starting' ? 'Starting camera…' : status.kind === 'capturing' ? 'Captured — checking…' : hint}
            </p>
          </>
        )}
      </div>

      <div className="mt-4 flex items-center justify-center gap-[22px]">
        <button
          type="button"
          onClick={() => void toggleTorch()}
          disabled={!torchAvailable || status.kind !== 'aiming'}
          aria-pressed={torchAvailable ? torchOn : undefined}
          aria-label="Flashlight"
          title={torchAvailable ? undefined : 'Flashlight not supported on this camera'}
          className={TOOL_BUTTON}
        >
          {torchOn ? <FlashlightOff size={20} aria-hidden="true" /> : <Flashlight size={20} aria-hidden="true" />}
        </button>
        <button
          type="button"
          onClick={() => void capture(true)}
          disabled={status.kind !== 'aiming'}
          aria-label="Take photo now"
          className={cx(TOOL_BUTTON, 'h-[58px] w-[58px] border-2 border-ink')}
        >
          <Camera size={24} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          aria-label="Upload a photo of the SecureCode"
          className={TOOL_BUTTON}
        >
          <ImageUp size={20} aria-hidden="true" />
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) onCaptureRef.current(file);
          }}
        />
      </div>
      <p className="mt-2 text-center text-[0.76rem] text-muted">
        {decoder === 'failed'
          ? 'Auto-capture is unavailable here. Fit the SecureCode in the frame and tap the shutter.'
          : 'Fit the whole SecureCode inside the frame. It captures automatically once it is clear and close enough, or tap the shutter.'}
      </p>
    </div>
  );
}
