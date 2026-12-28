import { Camera, CameraOff, Flashlight, FlashlightOff, ImageUp, Smartphone } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/ui/Button';
import { runBracket, TORCH_SETTLE_MS, type BracketCamera, type Reading } from '../lib/bracket';
import { noteCapture } from '../lib/captureNote';
import {
  applyControl,
  cameraControls,
  canFocus,
  choosePath,
  chooseZoom,
  currentZoom,
  needsCameraApp,
  openBackCamera,
  setTorch,
  streamSize,
  takeStill,
  type CapturePath,
} from '../lib/capturePath';
import { assessCodes, guideHint, toStagePercent, type CodeGuide, type DetectedCode } from '../lib/codeGuide';
import { createCodeReader, type CodeReader, type ReaderState } from '../lib/codeReader';
import { assessColourGrids, locateColourLabel } from '../lib/colourGuide';
import { cx } from '../lib/cx';
import { glareShare, prepareLabelPhoto, type PreparedPhoto, type Square } from '../lib/labelCrop';
import { boxBrightness, labelSharpness } from '../lib/labelSharpness';
import { retakesSoFar, TRIES_BEFORE_CAMERA_APP } from '../lib/retakes';
import { ScanReticle } from './ScanReticle';

// Capture only happens when the SecureCode is found at a usable size (a classic one by its two
// DataMatrix codes, a colour-matrix one by its grids' colours), and the frame is also bright,
// steady and sharp for LOCK_MS. The sharpest frame of a burst is uploaded after re-checking that
// the SecureCode is still in it.
//
// The page is kept light for older phones: the video is scaled down on the GPU (canvases without
// willReadFrequently, so a 4K frame is never copied to the CPU), only small buffers are read back,
// the checks run about 10 times a second rather than on every animation frame, and zxing runs in
// a Web Worker.
const QUALITY = { brightMin: 55, brightMax: 235, overexposedMax: 0.1, sharpMin: 25, motionMax: 6 };
/** Let exposure and focus settle, and give the shopper time to aim, before auto-capture. */
const WARM_UP_MS = 1000;
/** How long every check must pass without a break. Time, not frames: frame rates vary by phone. */
const LOCK_MS = 800;
/** How often the frame's light, sharpness and steadiness are checked. */
const QUALITY_EVERY_MS = 100;
/** Motion is measured per camera frame at this rate, whatever the time between checks. */
const FRAME_MS = 1000 / 30;
/** How often to look for the SecureCode, and how long a result counts as current. */
const DETECT_EVERY_MS = 200;
const DETECTION_FRESH_MS = 700;
/**
 * While colour grids are in view, the DataMatrix search runs on every n-th look only: a classic
 * label's DataMatrix modules are printed in dark colours, so the colour guide alone could take one
 * for colour grids. Found DataMatrix codes always win.
 */
const CLASSIC_CHECK_EVERY = 3;
const BURST = 3;
/** After a tap on the shutter, wait at most this long for the shake to settle. */
const SETTLE_MS = 1500;
/** A still is cut wider than the frame by this much: its field of view may differ a little from the video's. */
const STILL_ROOM = 1.25;
const ANALYSIS_PX = 180;
const DECODE_PX = 640;
/** The reticle covers this share of the square stage; the upload adds padding around it. */
const RETICLE_SHARE = 0.72;
const CROP_PADDING = 0.2;
const CROP_SHARE = Math.min(RETICLE_SHARE * (1 + CROP_PADDING), 1);

const TOOL_BUTTON =
  'grid h-[46px] w-[46px] place-items-center rounded-full border border-line-strong bg-panel text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40';

/** Looks per bracket reading, and the time between them. */
const MEASURE_LOOKS = 3;
const MEASURE_GAP_MS = 100;
/** A colour label seen this recently counts as in view when the photo is taken. */
const COLOUR_FRESH_MS = 1500;
const USE_CAMERA_HINT = 'SecureCode found — tap “Take the photo”';

type CaptureStatus =
  | { kind: 'starting' }
  | { kind: 'aiming' }
  | { kind: 'tuning' }
  | { kind: 'capturing' }
  | { kind: 'denied' }
  | { kind: 'unavailable'; reason: string };

// One reader for the page's life: the worker and its wasm load once, not on every scan.
let sharedReader: CodeReader | null = null;
let readerState: ReaderState = 'loading';
function codeReader(): CodeReader {
  if (!sharedReader) {
    sharedReader = createCodeReader();
    sharedReader.ready.then(
      () => {
        readerState = 'ready';
      },
      () => {
        readerState = 'failed';
      },
    );
  }
  return sharedReader;
}

interface FrameAssessment {
  guide: CodeGuide;
  codes: DetectedCode[];
  /** The SecureCode in view is a colour-matrix one (red/green/blue grids, no DataMatrix). */
  colour: boolean;
}

/**
 * Classic SecureCodes are found by their two DataMatrix codes; colour-matrix ones by their grids'
 * colours. The colour guide runs first (cheap, on this thread); the DataMatrix search is skipped
 * while colour grids are in view, unless `checkClassic`. The frame's pixels go to the worker.
 */
async function assessFrame(image: ImageData, cropPx: number, checkClassic: boolean): Promise<FrameAssessment> {
  const colourGuide = assessColourGrids(image.data, DECODE_PX, cropPx);
  const colourSeen = colourGuide.kind !== 'none';
  if (colourSeen && !checkClassic) return { guide: colourGuide, codes: [], colour: true };
  const codes = readerState === 'ready' ? await codeReader().find(image).catch(() => []) : [];
  const guide = assessCodes(codes, DECODE_PX, cropPx);
  if (guide.kind !== 'none') return { guide, codes, colour: false };
  return { guide: colourGuide, codes, colour: colourSeen };
}

/** Codes compared at a few pixels' grain, so the outline only re-renders when it visibly moves. */
function codesKey(codes: DetectedCode[]): string {
  return codes.map((code) => code.text + code.corners.map((p) => `${Math.round(p.x / 4)},${Math.round(p.y / 4)}`).join(';')).join('|');
}

interface FrameReading {
  brightness: number;
  overexposed: number;
  sharpness: number;
  motion: number;
  gray: Float32Array;
}

/** `elapsedMs`: time since `previous` was read; motion is scaled to one camera frame's worth. */
function readFrame(ctx: CanvasRenderingContext2D, previous: Float32Array | null, elapsedMs = FRAME_MS): FrameReading {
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
    motion = (diff / (pixels / 3)) * Math.min(1, FRAME_MS / Math.max(elapsedMs, 1));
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

/**
 * The part of a camera still that was under the frame, with room to spare. A 16:9 video is the middle
 * of the 4:3 sensor at full width, so the still's long side matches the video's long side.
 */
function reticleInStill(video: HTMLVideoElement): (width: number, height: number) => Square {
  const videoLong = Math.max(video.videoWidth, video.videoHeight);
  const videoShort = Math.min(video.videoWidth, video.videoHeight);
  return (width, height) => {
    const scale = Math.max(width, height) / videoLong;
    const side = Math.min(videoShort * CROP_SHARE * STILL_ROOM * scale, width, height);
    return { sx: (width - side) / 2, sy: (height - side) / 2, side };
  };
}

/** Waits (up to SETTLE_MS) until the picture is steady for two checks in a row. */
async function settle(video: HTMLVideoElement, ctx: CanvasRenderingContext2D): Promise<void> {
  const until = performance.now() + SETTLE_MS;
  let previous: Float32Array | null = null;
  let previousAt = 0;
  let steady = 0;
  while (performance.now() < until && steady < 2) {
    const { sx, sy, side } = cropUnderReticle(video);
    ctx.drawImage(video, sx, sy, side, side, 0, 0, ANALYSIS_PX, ANALYSIS_PX);
    const now = performance.now();
    const reading = readFrame(ctx, previous, previous ? now - previousAt : FRAME_MS);
    steady = previous && reading.motion <= QUALITY.motionMax ? steady + 1 : 0;
    previous = reading.gray;
    previousAt = now;
    await new Promise((resolve) => setTimeout(resolve, QUALITY_EVERY_MS));
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The colour label as the video shows it now: the sharpest of a few looks, or null when it isn't in view. */
async function measureLabel(video: HTMLVideoElement, ctx: CanvasRenderingContext2D): Promise<Reading | null> {
  let best: Reading | null = null;
  for (let look = 0; look < MEASURE_LOOKS; look++) {
    if (look > 0) await pause(MEASURE_GAP_MS);
    const { sx, sy, side } = cropUnderReticle(video);
    ctx.drawImage(video, sx, sy, side, side, 0, 0, DECODE_PX, DECODE_PX);
    const { data } = ctx.getImageData(0, 0, DECODE_PX, DECODE_PX);
    const found = locateColourLabel(data, DECODE_PX, side);
    if (!found.box) continue;
    const reading: Reading = {
      sharpness: labelSharpness(data, DECODE_PX, found.box),
      brightness: boxBrightness(data, DECODE_PX, found.box),
      glare: glareShare(data, DECODE_PX, found.box),
      cellPx: found.cellPx * (side / DECODE_PX),
      share: Math.max(found.box.x1 - found.box.x0, found.box.y1 - found.box.y0) / DECODE_PX,
    };
    if (!best || reading.sharpness > best.sharpness) best = reading;
  }
  return best;
}

/**
 * A GPU-backed canvas (no willReadFrequently): drawing the camera frame into it and scaling it
 * down stays on the GPU, and only this small canvas is ever read back.
 */
function makeCanvas(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d') };
}

interface LabelCaptureProps {
  /** Called once with the photo to verify: the sharpest burst frame, or an uploaded file. */
  onCapture: (photo: Blob) => void;
}

/** Photographs the printed SecureCode for the engine, which checks the print itself. */
export function LabelCapture({ onCapture }: LabelCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraAppRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const pathRef = useRef<CapturePath>(choosePath());
  const aimingRef = useRef(false);
  const torchOnRef = useRef(false);
  /** When a colour label was last seen in the live view. */
  const colourSeenAtRef = useRef(-Infinity);
  const resumeRef = useRef<() => void>(() => undefined);
  const onCaptureRef = useRef(onCapture);
  const [status, setStatus] = useState<CaptureStatus>({ kind: 'starting' });
  const [decoder, setDecoder] = useState<ReaderState>(readerState);
  const [hint, setHint] = useState('Point the camera at the SecureCode');
  const [progress, setProgress] = useState(0);
  const [codes, setCodes] = useState<DetectedCode[]>([]);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  /** After retakes in a row, the phone's own camera app is put forward: it focuses closer and has a flash. */
  const [cameraAppFirst] = useState(() => retakesSoFar() >= TRIES_BEFORE_CAMERA_APP);
  /** This browser gives only video, so a colour label's photo has to come from the phone's own camera. */
  const [videoOnly, setVideoOnly] = useState(() => choosePath() === 'frame');

  useEffect(() => {
    onCaptureRef.current = onCapture;
  });

  useEffect(() => {
    let active = true;
    codeReader().ready.then(
      () => {
        if (active) setDecoder('ready');
      },
      () => {
        if (active) setDecoder('failed');
      },
    );
    return () => {
      active = false;
    };
  }, []);

  /** Sends a picture once it has been found, judged and cut; a picture that fails goes back to aiming. */
  const send = useCallback((prepared: PreparedPhoto) => {
    if (prepared.kind === 'photo') {
      onCaptureRef.current(prepared.photo);
      return;
    }
    setHint(prepared.hint);
    resumeRef.current();
  }, []);

  /** `manual`: the shopper tapped the shutter, so the photo is sent even if the SecureCode wasn't recognised. */
  const capture = useCallback(
    async (manual: boolean) => {
      const video = videoRef.current;
      if (!video || !video.videoWidth) return;
      aimingRef.current = false;
      const track = streamRef.current?.getVideoTracks()[0];
      const userTorch = torchOnRef.current;
      let note = `path=${pathRef.current} ${manual ? 'tap' : 'auto'}`;
      let usedTorch = userTorch;
      // The colour label was on the live video just now, so the photo should show it too.
      const colourSeen = performance.now() - colourSeenAtRef.current <= COLOUR_FRESH_MS;
      if (needsCameraApp(pathRef.current, colourSeen)) {
        send({ kind: 'retake', hint: USE_CAMERA_HINT });
        return;
      }

      // A colour label: try the other light and another zoom on the live video, keep the best, then
      // take one photo under it. (A classic label is read by its DataMatrix codes and needs none of this.)
      const tuneCtx = makeCanvas(DECODE_PX).ctx;
      if (track && tuneCtx && colourSeen) {
        setStatus({ kind: 'tuning' });
        const controls = cameraControls(track);
        const camera: BracketCamera = {
          measure: () => measureLabel(video, tuneCtx),
          wait: pause,
          setTorch: controls.torch ? (on) => setTorch(track, on) : undefined,
          // A camera still keeps the zoom only as a crop of the same sensor, so zoom is tried on the frame path only.
          setZoom: pathRef.current === 'frame' && controls.zoom ? (zoom) => applyControl(track, { zoom }) : undefined,
        };
        const chosen = await runBracket(camera, {
          torch: userTorch,
          zoom: currentZoom(track),
          zoomMax: controls.zoom?.max,
          zoomMin: controls.zoom?.min,
        });
        note += ` ${chosen.note}`;
        usedTorch = chosen.torch;
      }
      setStatus({ kind: 'capturing' });
      noteCapture(note);
      // The torch the bracket chose is for this photo only; afterwards the shopper's own setting is back.
      const restoreTorch = () => {
        if (track && usedTorch !== userTorch) {
          usedTorch = userTorch;
          void setTorch(track, userTorch);
        }
      };

      // Path A: the camera's own still photo, cut to what was under the frame if no colour label is found.
      if (pathRef.current === 'still' && track) {
        const still = await takeStill(track);
        if (still) {
          let prepared = await prepareLabelPhoto(still, { otherwise: reticleInStill(video) });
          if (colourSeen && prepared.kind === 'photo' && !prepared.colour) {
            // The video showed the label but the photo doesn't: light or focus was still moving when
            // it was taken. Another photo after a pause costs a second; sending this one costs a try.
            await pause(TORCH_SETTLE_MS);
            const again = await takeStill(track);
            noteCapture(`${note} still=again`);
            if (again) {
              const second = await prepareLabelPhoto(again, { otherwise: reticleInStill(video) });
              if (second.kind !== 'photo' || second.colour) prepared = second;
            }
          }
          restoreTorch();
          send(prepared);
          return;
        }
        // No still, or too slow: frames from now on, from the largest stream the camera gives.
        noteCapture(`${note} still=failed`);
        pathRef.current = 'frame';
        setVideoOnly(true);
        if (needsCameraApp(pathRef.current, colourSeen)) {
          restoreTorch();
          send({ kind: 'retake', hint: USE_CAMERA_HINT });
          return;
        }
        const { width, height } = streamSize('frame');
        void applyControl(track, { width, height });
      }

      // Path B: the sharpest steady frame of a short burst.
      const analysis = makeCanvas(ANALYSIS_PX);
      const decode = makeCanvas(DECODE_PX);
      if (!analysis.ctx || !decode.ctx) {
        setStatus({ kind: 'unavailable', reason: "This browser can't capture photos." });
        return;
      }
      // A tap shakes the phone: wait for it to settle, so the shake isn't in the picture.
      if (manual) await settle(video, analysis.ctx);

      const { sx, sy, side } = cropUnderReticle(video);
      const full = document.createElement('canvas');
      full.width = Math.round(side);
      full.height = Math.round(side);
      const fullCtx = full.getContext('2d');
      if (!fullCtx) {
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
      restoreTorch();
      if (!best) {
        send({ kind: 'retake', hint: 'Camera stalled — hold still and try again' });
        return;
      }

      // Don't auto-upload a frame the engine can't read: the SecureCode must still be in it.
      // A tap on the shutter is the shopper's call, so that photo goes unless it is plainly unusable.
      if (!manual) {
        decode.ctx.drawImage(full, 0, 0, DECODE_PX, DECODE_PX);
        const seen = await assessFrame(decode.ctx.getImageData(0, 0, DECODE_PX, DECODE_PX), side, true);
        if (seen.guide.kind !== 'ok') {
          send({ kind: 'retake', hint: 'Moved too soon — hold still until the photo is taken' });
          return;
        }
      }
      const prepared = await prepareLabelPhoto(full, { otherwise: 'whole' });
      // A colour label the live view had missed.
      if (prepared.kind === 'photo' && needsCameraApp('frame', prepared.colour)) send({ kind: 'retake', hint: USE_CAMERA_HINT });
      else send(prepared);
    },
    [send],
  );

  /** Path C: a photo from the phone's own camera app, found, judged and cut like the others. */
  const fromCameraApp = useCallback(
    async (file: File) => {
      aimingRef.current = false;
      setStatus({ kind: 'capturing' });
      noteCapture('path=app');
      send(await prepareLabelPhoto(file, { otherwise: 'whole' }));
    },
    [send],
  );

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
    let previousAt = 0;
    let startedAt = 0;
    let passingSince: number | null = null;
    let shownHint = '';
    let shownProgress = -1;
    let shownCodes = '';
    let detecting = false;
    let lastDetectAt = 0;
    let looks = 0;
    let guide: CodeGuide = { kind: 'none' };
    let guideAt = 0;
    let guideColour = false;
    const analysis = makeCanvas(ANALYSIS_PX);
    const decode = makeCanvas(DECODE_PX);

    const tick = () => {
      if (cancelled || !aimingRef.current) return;
      const now = performance.now();
      if (analysis.ctx && decode.ctx && video.readyState >= 2 && video.videoWidth && now - previousAt >= QUALITY_EVERY_MS) {
        // The camera frame is scaled down once, on the GPU; both checks read from that copy.
        const { sx, sy, side } = cropUnderReticle(video);
        decode.ctx.drawImage(video, sx, sy, side, side, 0, 0, DECODE_PX, DECODE_PX);
        analysis.ctx.drawImage(decode.canvas, 0, 0, ANALYSIS_PX, ANALYSIS_PX);
        const reading = readFrame(analysis.ctx, previous, now - previousAt);
        previous = reading.gray;
        previousAt = now;

        if (!detecting && now - lastDetectAt >= DETECT_EVERY_MS) {
          detecting = true;
          lastDetectAt = now;
          const checkClassic = looks++ % CLASSIC_CHECK_EVERY === 0;
          assessFrame(decode.ctx.getImageData(0, 0, DECODE_PX, DECODE_PX), side, checkClassic)
            .then((seen) => {
              if (cancelled) return;
              guide = seen.guide;
              guideAt = performance.now();
              guideColour = seen.colour;
              if (seen.colour && seen.guide.kind !== 'none') colourSeenAtRef.current = guideAt;
              const key = codesKey(seen.codes);
              if (key !== shownCodes) {
                shownCodes = key;
                setCodes(seen.codes);
              }
            })
            .catch(() => undefined)
            .finally(() => {
              detecting = false;
            });
        }

        // A colour-matrix label needs no DataMatrix decoder, so it can be found while zxing loads.
        const seen = now - guideAt <= DETECTION_FRESH_MS ? guide : ({ kind: 'none' } as const);
        let problem: string | null;
        let autoCapture = false;
        if (seen.kind === 'ok') {
          // iPhone: the photo comes from the phone's camera, which only a tap can open.
          const byHand = needsCameraApp(pathRef.current, guideColour);
          problem = byHand ? USE_CAMERA_HINT : null;
          autoCapture = !byHand;
        } else if (seen.kind === 'none' && readerState === 'loading') problem = 'Loading the scanner…';
        else if (seen.kind === 'none' && readerState === 'failed') problem = null;
        else problem = guideHint(seen);
        problem ??= qualityHint(reading);

        if (problem || !autoCapture) passingSince = null;
        else passingSince ??= now;
        const held = passingSince === null ? 0 : now - passingSince;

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

    const openCamera = () => {
      openBackCamera(streamSize(pathRef.current))
        .then(async (stream) => {
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          streamRef.current = stream;
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          const track = stream.getVideoTracks()[0];
          if (track) {
            const controls = cameraControls(track);
            // No lens here that focuses: the page's photos would be blurred, the camera app's won't be.
            if (!canFocus(track)) {
              pathRef.current = 'frame';
              setVideoOnly(true);
            }
            setTorchAvailable(Boolean(controls.torch));
            if (controls.focusMode?.includes('continuous')) void applyControl(track, { focusMode: 'continuous' });
            // On the frame path the video is the photo: zoom in so the phone stays where it can focus.
            const zoom = pathRef.current === 'frame' ? chooseZoom(controls) : null;
            if (zoom !== null) void applyControl(track, { zoom });
          }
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
    };

    resumeRef.current = () => {
      if (cancelled) return;
      cancelAnimationFrame(frame);
      passingSince = null;
      previous = null;
      const track = streamRef.current?.getVideoTracks()[0];
      if (track && (track.readyState === 'ended' || track.muted)) {
        // The phone's own camera took the lens away (iPhone): the old stream stays frozen, so ask again.
        streamRef.current?.getTracks().forEach((old) => old.stop());
        streamRef.current = null;
        aimingRef.current = false;
        setStatus({ kind: 'starting' });
        openCamera();
        return;
      }
      void video.play().catch(() => undefined);
      aimingRef.current = true;
      setStatus({ kind: 'aiming' });
      frame = requestAnimationFrame(tick);
    };

    // Closing the phone's camera without a photo comes back here. (React has no prop for this event.)
    const cameraApp = cameraAppRef.current;
    const closedWithoutPhoto = () => {
      if (streamRef.current) resumeRef.current();
    };
    cameraApp?.addEventListener('cancel', closedWithoutPhoto);

    // Deferred a tick so React's dev double-mount doesn't open two camera streams.
    const timer = window.setTimeout(openCamera, 0);

    return () => {
      cancelled = true;
      aimingRef.current = false;
      window.clearTimeout(timer);
      cameraApp?.removeEventListener('cancel', closedWithoutPhoto);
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
      torchOnRef.current = !torchOn;
      setTorchOn(!torchOn);
    } catch {
      setTorchAvailable(false);
    }
  };

  const blocked = status.kind === 'denied' || status.kind === 'unavailable';
  const busy = status.kind === 'capturing' || status.kind === 'tuning';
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
            <p className="text-[0.78rem] text-muted">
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
              {status.kind === 'starting'
                ? 'Starting camera…'
                : status.kind === 'tuning'
                  ? 'Finding the best light and zoom — hold still'
                  : status.kind === 'capturing'
                    ? 'Captured — checking…'
                    : hint}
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
          onClick={() => {
            // Opened from the tap itself: a phone's camera can't be opened any later than that.
            const colourSeen = performance.now() - colourSeenAtRef.current <= COLOUR_FRESH_MS;
            if (needsCameraApp(pathRef.current, colourSeen)) cameraAppRef.current?.click();
            else void capture(true);
          }}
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
            if (file) {
              noteCapture('path=upload');
              onCaptureRef.current(file);
            }
          }}
        />
        <input
          ref={cameraAppRef}
          type="file"
          accept="image/*"
          capture="environment"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void fromCameraApp(file);
          }}
        />
      </div>
      <p className="mt-2 text-center text-[0.76rem] text-muted">
        {decoder === 'failed'
          ? 'Auto-capture is unavailable here. Fit the SecureCode in the frame and tap the shutter.'
          : 'Fit the whole SecureCode inside the frame. It captures automatically once it is clear and close enough, or tap the shutter.'}
      </p>
      {!blocked &&
        (videoOnly || cameraAppFirst ? (
          <div role="note" className="mt-3 flex flex-col items-center gap-2 rounded-2xl border border-line-strong bg-panel px-4 py-3 text-center">
            <p className="text-[0.8rem] text-ink">
              {videoOnly
                ? 'On this phone the check needs a photo from your camera. Hold steady, with the SecureCode filling most of the picture.'
                : "Still not clear? Your phone's own camera app can focus closer and use the flash. Take the photo there, holding the phone steady with the SecureCode filling most of the picture."}
            </p>
            <Button variant="primary" onClick={() => cameraAppRef.current?.click()} disabled={busy}>
              <Smartphone size={18} aria-hidden="true" />
              {videoOnly ? 'Take the photo' : "Use the phone's camera"}
            </Button>
          </div>
        ) : (
          <div className="mt-1 flex justify-center">
            <button
              type="button"
              onClick={() => cameraAppRef.current?.click()}
              disabled={busy}
              className="text-[0.76rem] font-medium text-ink underline underline-offset-2 disabled:opacity-40"
            >
              Use the phone&apos;s camera app instead
            </button>
          </div>
        ))}
    </div>
  );
}
