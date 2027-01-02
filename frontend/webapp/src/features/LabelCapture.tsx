import { Camera, Flashlight, FlashlightOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AIM_HINT, FOCUS_FLOOR, NEW_GATE, nextGate, tapTooFar, type Gate, type Look } from '../lib/aimGate';
import { followBox, NO_BOX } from '../lib/boxTrack';
import { DARK, runBracket, TORCH_SETTLE_MS, type BracketCamera, type Reading } from '../lib/bracket';
import { noteCapture } from '../lib/captureNote';
import {
  applyControl,
  cameraControls,
  canFocus,
  canTakeStill,
  countStill,
  currentZoom,
  isRealPhoto,
  lensNumber,
  openBackCamera,
  setTorch,
  stillWorthAsking,
  takeStill,
  type LiveProblem,
} from '../lib/capturePath';
import { assessCodes, boundsOf, toStagePercent } from '../lib/codeGuide';
import { createCodeReader, type CodeReader, type ReaderState } from '../lib/codeReader';
import { locateColourLabel, type Box } from '../lib/colourGuide';
import { cx } from '../lib/cx';
import { glareShare, MAX_GLARE_SHARE, prepareLabelPhoto, type PreparedPhoto, type Square } from '../lib/labelCrop';
import { boxBrightness, labelSharpness } from '../lib/labelSharpness';
import { isIPhone } from '../lib/phoneCamera';
import type { RetakeHint } from '../lib/retakes';
import { CodeBox } from './CodeBox';
import { RetakeNote } from './RetakeNote';
import { ScanReticle } from './ScanReticle';

// The live scanner, for phones whose browser can take a real photo (lib/capturePath.ts, `captureMode`).
// A box shows that the SecureCode is found, one line says what to change, and when the size, the light and
// the focus are right (lib/aimGate.ts) the photo is taken. What is sent is the camera's own still photo.
// When this phone can't give one, the screen hands over to the phone's own camera (onUnavailable); an iPhone
// stays here and sends the live picture of that same moment, noted as a video frame.
//
// The picture on the screen is enlarged, the camera's is not: a small label looks as large as if the phone
// were held close, while it stays where the lens can focus.
//
// The page is kept light for older phones: the video is scaled down on the GPU (canvases without
// willReadFrequently, so a frame is never copied to the CPU whole), only small buffers are read back,
// the checks run about 10 times a second rather than on every animation frame, and zxing runs in
// a Web Worker.
const QUALITY = { brightMin: 55, brightMax: 235, overexposedMax: 0.1, sharpMin: 25, motionMax: 6 };
/** Let exposure and focus settle, and give the shopper time to aim, before auto-capture. */
const WARM_UP_MS = 1000;
/** The same, when the screen shows what to change this time: long enough to read it. */
const READ_ADVICE_MS = 2500;
/** How often the frame's light, sharpness and steadiness are checked. */
const QUALITY_EVERY_MS = 100;
/** Motion is measured per camera frame at this rate, whatever the time between checks. */
const FRAME_MS = 1000 / 30;
/** How often to look for the SecureCode. */
const DETECT_EVERY_MS = 200;
/**
 * While colour grids are in view, the DataMatrix search runs on every n-th look only: a classic
 * label's DataMatrix modules are printed in dark colours, so the colour guide alone could take one
 * for colour grids. Found DataMatrix codes always win.
 */
const CLASSIC_CHECK_EVERY = 3;
/** After a tap on the camera button, wait at most this long for the shake to settle. */
const SETTLE_MS = 1500;
/** What is sent is cut wider than the frame by this much: a still's field of view may differ a little from the video's. */
const STILL_ROOM = 1.25;
const ANALYSIS_PX = 180;
const DECODE_PX = 640;
/** This share of a 16:9 picture's short side is searched and measured (the focus floor was read on it). */
const CROP_SHARE = 0.864;
/** The aim gate counts a cell's size in a video this wide; other streams are converted. */
const STREAM_LONG_PX = 1920;
/** The preview is enlarged until a SecureCode at the right distance is this share of it. */
const LABEL_SHARE = 0.34;
/** That SecureCode's width in a STREAM_LONG_PX video: 27.2 cells of 7.5 px. */
const LABEL_PX = 204;
const MAX_ENLARGE = 3;
/** The box is drawn this share of the grids' size outside them: they have a border of their own. */
const BOX_ROOM = 0.06;
/** The SecureCode must be this far inside the picture, in percent of it. */
const EDGE = 1;

const TOOL_BUTTON =
  'grid h-[46px] w-[46px] place-items-center rounded-full border border-line-strong bg-panel text-ink hover:border-ink disabled:cursor-not-allowed disabled:opacity-40';

/** Looks per bracket reading, and the time between them. */
const MEASURE_LOOKS = 3;
const MEASURE_GAP_MS = 100;
/** A colour label seen this recently counts as in view when the photo is taken. */
const COLOUR_FRESH_MS = 1500;
/** Back on the page after a call or another app: the time given to the camera to come back by itself. */
const RETURN_CHECK_MS = 600;
/** Colours the server couldn't read or found pale: its advice is daylight and no torch, so none is tried. */
const NO_TORCH_AFTER: ReadonlySet<string> = new Set(['colours_missing', 'colours_unreadable', 'photo_glare']);

type CaptureStatus =
  | { kind: 'starting' }
  | { kind: 'aiming' }
  | { kind: 'tuning' }
  | { kind: 'capturing' }
  | { kind: 'checking' };

/** The line on the picture for each step but aiming, which says what to do next. */
const STEP: Record<Exclude<CaptureStatus['kind'], 'aiming'>, string> = {
  starting: 'Starting camera…',
  tuning: 'Finding the best light, hold still',
  capturing: 'Taking the photo, hold still',
  checking: 'Checking the photo…',
};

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

/** How the video is shown and measured, from its size. */
interface View {
  /** The preview is this much larger than the video fitted to the screen. */
  enlarge: number;
  /** Canvas px to px of a STREAM_LONG_PX video. */
  toStreamPx: number;
  /** Side of the searched square, in video px, and as a share of the preview's side. */
  cropPx: number;
  cropShare: number;
}

/**
 * Side of the searched square, in video px. A 4:3 video (an iPhone's) shows more across than a 16:9 one, not
 * more along: the same part of the scene is searched in both, so a cell is as many px of the copy searched.
 */
function searchedSide(long: number, short: number): number {
  return Math.min(short, (long * 9) / 16) * CROP_SHARE;
}

function viewOf(video: HTMLVideoElement): View {
  const long = Math.max(video.videoWidth, video.videoHeight) || STREAM_LONG_PX;
  const short = Math.min(video.videoWidth, video.videoHeight) || long;
  const cropPx = searchedSide(long, short);
  const labelPx = LABEL_PX * (long / STREAM_LONG_PX);
  return {
    enlarge: Math.min(Math.max((LABEL_SHARE * short) / labelPx, 1), MAX_ENLARGE),
    toStreamPx: (cropPx / DECODE_PX) * (STREAM_LONG_PX / long),
    cropPx,
    cropShare: cropPx / short,
  };
}

const mapBox = (box: Box, map: (value: number) => number): Box => ({ x0: map(box.x0), y0: map(box.y0), x1: map(box.x1), y1: map(box.y1) });

function grown(box: Box, share: number): Box {
  const room = Math.max(box.x1 - box.x0, box.y1 - box.y0) * share;
  return { x0: box.x0 - room, y0: box.y0 - room, x1: box.x1 + room, y1: box.y1 + room };
}

interface FrameAssessment {
  look: Look;
  /** Where the SecureCode is, in percent of the picture shown. */
  box: Box | null;
  /** Mean brightness of a colour label's grids. */
  brightness: number | null;
}

/**
 * Classic SecureCodes are found by their two DataMatrix codes; colour-matrix ones by their grids'
 * colours. The colour guide runs first (cheap, on this thread); the DataMatrix search is skipped
 * while colour grids are in view, unless `checkClassic`. The frame's pixels go to the worker.
 */
async function assessFrame(image: ImageData, view: View, frame: FrameReading, checkClassic: boolean): Promise<FrameAssessment> {
  const { data } = image;
  const found = locateColourLabel(data, DECODE_PX, view.cropPx);
  const moving = frame.motion > QUALITY.motionMax;
  const onScreen = (box: Box) => mapBox(box, (value) => toStagePercent(value, DECODE_PX, view.cropShare, view.enlarge));
  const inView = (box: Box) => Math.min(box.x0, box.y0) >= EDGE && Math.max(box.x1, box.y1) <= 100 - EDGE;

  const colour = (): FrameAssessment => {
    const { guide, box, square, cellPx } = found;
    if (guide.kind === 'none') return { look: { kind: 'none' }, box: null, brightness: null };
    const shown = box ? onScreen(grown(box, BOX_ROOM)) : null;
    if (guide.kind === 'partial' || !box || !square || !inView(onScreen(box))) return { look: { kind: 'partial' }, box: shown, brightness: null };
    const brightness = boxBrightness(data, DECODE_PX, square);
    const light = brightness < QUALITY.brightMin ? 'dark' : glareShare(data, DECODE_PX, box) > MAX_GLARE_SHARE ? 'glare' : 'ok';
    const sharpness = labelSharpness(data, DECODE_PX, square);
    return { look: { kind: 'colour', cellPx: cellPx * view.toStreamPx, sharpness, moving, light }, box: shown, brightness };
  };

  // Measured before the search: the search takes the frame's pixels to its own thread, and none are left here.
  const asColour = colour();
  if (found.guide.kind !== 'none' && !checkClassic) return asColour;
  const codes = readerState === 'ready' ? await codeReader().find(image).catch(() => []) : [];
  const guide = assessCodes(codes, DECODE_PX, view.cropPx);
  if (guide.kind === 'none') return asColour;
  const bounds = boundsOf(codes.flatMap((code) => code.corners));
  const box = onScreen(grown(bounds, BOX_ROOM));
  if (guide.kind === 'partial' || !inView(onScreen(bounds))) return { look: { kind: 'partial' }, box, brightness: null };
  const burnt = frame.brightness > QUALITY.brightMax || frame.overexposed > QUALITY.overexposedMax;
  const light = frame.brightness < QUALITY.brightMin ? 'dark' : burnt ? 'glare' : 'ok';
  return { look: { kind: 'classic', size: guide.kind, sharp: frame.sharpness >= QUALITY.sharpMin, moving, light }, box, brightness: null };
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

/** The middle square of video that is searched, or a wider one (the picture is square and uses object-cover). */
function cropUnderReticle(video: HTMLVideoElement, room = 1) {
  const { videoWidth: width, videoHeight: height } = video;
  const short = Math.min(width, height);
  const side = Math.min(searchedSide(Math.max(width, height), short) * room, short);
  return { sx: (width - side) / 2, sy: (height - side) / 2, side };
}

/** The live picture as it is now, cut like a still. */
function liveFrame(video: HTMLVideoElement): HTMLCanvasElement | null {
  const { sx, sy, side } = cropUnderReticle(video, STILL_ROOM);
  const { canvas, ctx } = makeCanvas(Math.round(side));
  ctx?.drawImage(video, sx, sy, side, side, 0, 0, canvas.width, canvas.height);
  return ctx ? canvas : null;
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
    const side = Math.min(searchedSide(videoLong, videoShort) * STILL_ROOM * scale, width, height);
    return { sx: (width - side) / 2, sy: (height - side) / 2, side };
  };
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** The colour label as the video shows it now: the sharpest of a few looks, or null when it isn't in view. */
async function measureLabel(video: HTMLVideoElement, ctx: CanvasRenderingContext2D, looks = MEASURE_LOOKS): Promise<Reading | null> {
  let best: Reading | null = null;
  for (let look = 0; look < looks; look++) {
    if (look > 0) await pause(MEASURE_GAP_MS);
    const { sx, sy, side } = cropUnderReticle(video);
    ctx.drawImage(video, sx, sy, side, side, 0, 0, DECODE_PX, DECODE_PX);
    const { data } = ctx.getImageData(0, 0, DECODE_PX, DECODE_PX);
    const found = locateColourLabel(data, DECODE_PX, side);
    if (!found.box) continue;
    const reading: Reading = {
      sharpness: labelSharpness(data, DECODE_PX, found.square ?? found.box),
      brightness: boxBrightness(data, DECODE_PX, found.square ?? found.box),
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

/** Waits (up to SETTLE_MS) until the picture is steady, and a colour label in it sharp, twice in a row. */
async function settle(video: HTMLVideoElement, colour: boolean): Promise<void> {
  const { ctx } = makeCanvas(ANALYSIS_PX);
  const labelCtx = colour ? makeCanvas(DECODE_PX).ctx : null;
  if (!ctx) return;
  const until = performance.now() + SETTLE_MS;
  let previous: Float32Array | null = null;
  let previousAt = 0;
  let steady = 0;
  while (performance.now() < until && steady < 2) {
    const { sx, sy, side } = cropUnderReticle(video);
    ctx.drawImage(video, sx, sy, side, side, 0, 0, ANALYSIS_PX, ANALYSIS_PX);
    const now = performance.now();
    const reading = readFrame(ctx, previous, previous ? now - previousAt : FRAME_MS);
    const still = previous !== null && reading.motion <= QUALITY.motionMax;
    const label = still && labelCtx ? await measureLabel(video, labelCtx, 1) : null;
    steady = still && (!labelCtx || (label !== null && label.sharpness >= FOCUS_FLOOR)) ? steady + 1 : 0;
    previous = reading.gray;
    previousAt = now;
    await pause(QUALITY_EVERY_MS);
  }
}

interface LabelCaptureProps {
  /** Called once with the photo to verify, cut to the SecureCode. */
  onCapture: (photo: Blob) => void;
  /** This phone can't take the photo here: the phone's own camera has to. */
  onUnavailable: (problem: LiveProblem) => void;
  /** Set when the last photo of this scan was sent back: what to change this time. */
  retake?: RetakeHint | null;
}

const isGone = (track: MediaStreamTrack | undefined) => !track || track.readyState === 'ended' || track.muted;

/** Photographs the printed SecureCode for the engine, which checks the print itself. */
export function LabelCapture({ onCapture, onUnavailable, retake }: LabelCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const aimingRef = useRef(false);
  const torchOnRef = useRef(false);
  /** The page was hidden while a photo was being taken: a photo that failed then says nothing about the phone. */
  const wentAwayRef = useRef(false);
  /** The colour label as last seen in the live view. */
  const colourRef = useRef<{ at: number; look: Extract<Look, { kind: 'colour' }>; brightness: number } | null>(null);
  const gateRef = useRef<Gate>(NEW_GATE);
  /** Taps answered with "Move closer" since the last photo, for the note that goes with it. */
  const heldTapsRef = useRef(0);
  /** Goes back to aiming, with something to say first when the photo just taken was no use. */
  const resumeRef = useRef<(notice?: string) => void>(() => undefined);
  const onCaptureRef = useRef(onCapture);
  const onUnavailableRef = useRef(onUnavailable);
  const [status, setStatus] = useState<CaptureStatus>({ kind: 'starting' });
  const [decoder, setDecoder] = useState<ReaderState>(readerState);
  const [hint, setHint] = useState(AIM_HINT.searching);
  const [box, setBox] = useState<Box | null>(null);
  const [ready, setReady] = useState(false);
  /** The button was tapped while the label was too small: say so in large letters. */
  const [askedCloser, setAskedCloser] = useState(false);
  const [enlarge, setEnlarge] = useState(1);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const warmUpMs = retake ? READ_ADVICE_MS : WARM_UP_MS;
  const tryTorch = !NO_TORCH_AFTER.has(retake?.reason ?? '');

  useEffect(() => {
    onCaptureRef.current = onCapture;
    onUnavailableRef.current = onUnavailable;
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
    resumeRef.current(prepared.hint);
  }, []);

  /** `manual`: the shopper tapped the button, so the photo is sent even if the SecureCode wasn't recognised. */
  const capture = useCallback(
    async (manual: boolean) => {
      const video = videoRef.current;
      const track = streamRef.current?.getVideoTracks()[0];
      if (!video || !video.videoWidth || !track) return;
      aimingRef.current = false;
      wentAwayRef.current = false;
      const userTorch = torchOnRef.current;
      let usedTorch = userTorch;
      const lens = lensNumber(track);
      const iphone = isIPhone();
      const { state } = gateRef.current;
      // The colour label was on the live video just now, so the photo should show it too.
      const seen = colourRef.current && performance.now() - colourRef.current.at <= COLOUR_FRESH_MS ? colourRef.current : null;
      const colourSeen = seen !== null;
      let note = `path=still ${manual ? 'tap' : 'auto'} phone=${iphone ? 'ios' : 'android'}${lens === null ? '' : ` lens=${lens}`} gate=${state}`;
      if (iphone) note += ` video=${video.videoWidth}x${video.videoHeight}`;
      if (heldTapsRef.current > 0) note += ` held=${heldTapsRef.current}`;
      heldTapsRef.current = 0;
      if (seen) note += ` cell=${seen.look.cellPx.toFixed(1)} sharp=${seen.look.sharpness.toFixed(2)} light=${Math.round(seen.brightness)}`;

      // A dark colour label: try the torch on the live video, keep the better light, then take one photo
      // under it. In good light it is left alone: a torch washes the colours out. (Never on an iPhone,
      // which may switch it off for the photo.)
      const tuneCtx = seen && seen.brightness < DARK && tryTorch && !userTorch && !iphone ? makeCanvas(DECODE_PX).ctx : null;
      if (tuneCtx) {
        setStatus({ kind: 'tuning' });
        const camera: BracketCamera = {
          measure: () => measureLabel(video, tuneCtx),
          wait: pause,
          setTorch: cameraControls(track).torch ? (on) => setTorch(track, on) : undefined,
        };
        const chosen = await runBracket(camera, { torch: userTorch, zoom: currentZoom(track) });
        note += ` ${chosen.note}`;
        usedTorch = chosen.torch;
      }
      setStatus({ kind: 'capturing' });
      noteCapture(note);
      // A tap shakes the phone and a change of light makes the lens focus again: the photo waits for both.
      if (manual || tuneCtx) await settle(video, colourSeen);

      // An iPhone may give no photo, and its video can stand still after one that failed: the picture of this
      // moment, right and in focus, is kept until the photo is here.
      const spare = iphone ? liveFrame(video) : null;
      // The camera's own still photo, cut to what was under the frame if no colour label is found.
      let why = canTakeStill() ? 'given_up' : 'not_offered';
      const asked = stillWorthAsking();
      const taken = asked ? await takeStill(track, undefined, (reason) => (why = reason)) : null;
      const still = taken && (await isRealPhoto(taken)) ? taken : null;
      if (taken && !still) why = 'small';
      // The shopper left the screen while the photo was being taken: it must not pull them back.
      if (!streamRef.current) return;
      // A photo lost because the page was hidden says nothing about the phone.
      if (iphone && asked && (still || !wentAwayRef.current)) countStill(still !== null);
      let prepared: PreparedPhoto | null = null;
      if (still) {
        setStatus({ kind: 'checking' });
        prepared = await prepareLabelPhoto(still, { otherwise: reticleInStill(video) });
        if (colourSeen && prepared.kind === 'photo' && !prepared.colour) {
          // The video showed the label but the photo doesn't: light or focus was still moving when
          // it was taken. Another photo after a pause costs a second; sending this one costs a try.
          setStatus({ kind: 'capturing' });
          await pause(TORCH_SETTLE_MS);
          const again = await takeStill(track);
          noteCapture(`${note} still=again`);
          if (again) {
            setStatus({ kind: 'checking' });
            const second = await prepareLabelPhoto(again, { otherwise: reticleInStill(video) });
            if (second.kind !== 'photo' || second.colour) prepared = second;
          }
        }
        if (!streamRef.current) return;
      } else if (spare && !wentAwayRef.current) {
        noteCapture(note.replace('path=still', `path=frame still=none(${why})`));
        setStatus({ kind: 'checking' });
        prepared = await prepareLabelPhoto(spare, { otherwise: 'whole' });
        if (!streamRef.current) return;
      }
      // Safari keeps a canvas's memory until it is made small.
      if (spare) spare.width = spare.height = 0;
      // The torch the bracket chose was for this photo only: the shopper's own setting is back.
      if (usedTorch !== userTorch) void setTorch(track, userTorch);
      if (prepared) send(prepared);
      else if (wentAwayRef.current) send({ kind: 'retake', hint: AIM_HINT.searching });
      else onUnavailableRef.current('still_failed');
    },
    [send, tryTorch],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!window.isSecureContext || typeof navigator.mediaDevices?.getUserMedia !== 'function') {
      onUnavailableRef.current('no_camera');
      return;
    }

    let cancelled = false;
    let frame = 0;
    let previous: Float32Array | null = null;
    let previousAt = 0;
    let startedAt = 0;
    let detecting = false;
    let lastDetectAt = 0;
    let looks = 0;
    let track = NO_BOX;
    let notice = '';
    let noticeUntil = 0;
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
          assessFrame(decode.ctx.getImageData(0, 0, DECODE_PX, DECODE_PX), viewOf(video), reading, checkClassic)
            .then(({ look, box: found, brightness }) => {
              if (cancelled || !aimingRef.current) return;
              const at = performance.now();
              if (look.kind === 'colour') colourRef.current = { at, look, brightness: brightness ?? 0 };
              const gate = nextGate(gateRef.current, look, at);
              gateRef.current = gate;
              track = followBox(track, found, at);
              // React skips the render when nothing changed.
              setBox(track.box);
              setReady(gate.state === 'ready');
              if (gate.state !== 'too_far') setAskedCloser(false);
              setHint(at < noticeUntil && gate.state !== 'ready' ? notice : AIM_HINT[gate.state]);
              if (gate.fire && at >= noticeUntil && at - startedAt >= warmUpMs) void capture(false);
            })
            .catch(() => undefined)
            .finally(() => {
              detecting = false;
            });
        }
      }
      frame = requestAnimationFrame(tick);
    };

    /** Looks at the picture afresh, as when the scanner was opened. */
    const aim = () => {
      gateRef.current = NEW_GATE;
      colourRef.current = null;
      track = NO_BOX;
      previous = null;
      setBox(null);
      setReady(false);
      setAskedCloser(false);
      aimingRef.current = true;
      setStatus({ kind: 'aiming' });
      frame = requestAnimationFrame(tick);
    };

    const openCamera = () => {
      openBackCamera()
        .then(async (stream) => {
          if (cancelled) {
            stream.getTracks().forEach((track) => track.stop());
            return;
          }
          streamRef.current = stream;
          video.srcObject = stream;
          await video.play().catch(() => undefined);
          if (cancelled) return;
          const camera = stream.getVideoTracks()[0];
          // No lens here that focuses: photos taken here would be blurred, the phone's own won't be.
          if (camera && !canFocus(camera)) {
            onUnavailableRef.current('no_focus');
            return;
          }
          if (camera) {
            const controls = cameraControls(camera);
            setTorchAvailable(Boolean(controls.torch));
            if (controls.focusMode?.includes('continuous')) void applyControl(camera, { focusMode: 'continuous' });
          }
          setEnlarge(viewOf(video).enlarge);
          // A camera just opened has its torch off.
          torchOnRef.current = false;
          setTorchOn(false);
          startedAt = performance.now();
          aim();
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          const name = error instanceof DOMException ? error.name : '';
          if (name === 'NotAllowedError' || name === 'SecurityError') onUnavailableRef.current('denied');
          else if (name === 'NotFoundError' || name === 'OverconstrainedError') onUnavailableRef.current('no_camera');
          else onUnavailableRef.current('busy');
        });
    };

    let mutedCheck = 0;
    const reopenOrAim = () => {
      if (isGone(streamRef.current?.getVideoTracks()[0])) {
        // Another app took the camera, or the phone closed it while the page was hidden: ask again.
        streamRef.current?.getTracks().forEach((old) => old.stop());
        streamRef.current = null;
        aimingRef.current = false;
        setStatus({ kind: 'starting' });
        openCamera();
        return;
      }
      void video.play().catch(() => undefined);
      aim();
    };
    resumeRef.current = (said) => {
      if (cancelled) return;
      cancelAnimationFrame(frame);
      window.clearTimeout(mutedCheck);
      if (said) {
        notice = said;
        noticeUntil = performance.now() + READ_ADVICE_MS;
        setHint(said);
      }
      // An iPhone pauses the video for its photo and starts it again just after: that isn't a lost camera.
      if (streamRef.current?.getVideoTracks()[0]?.muted) mutedCheck = window.setTimeout(reopenOrAim, RETURN_CHECK_MS);
      else reopenOrAim();
    };

    // The phone was turned: the video's sides change places.
    const onResize = () => setEnlarge(viewOf(video).enlarge);
    video.addEventListener('resize', onResize);

    // Coming back from another app or a locked screen can leave a frozen picture.
    let returnCheck = 0;
    const onVisibility = () => {
      window.clearTimeout(returnCheck);
      if (document.visibilityState === 'hidden') {
        wentAwayRef.current = true;
        return;
      }
      returnCheck = window.setTimeout(() => {
        if (aimingRef.current && isGone(streamRef.current?.getVideoTracks()[0])) resumeRef.current();
      }, RETURN_CHECK_MS);
    };
    document.addEventListener('visibilitychange', onVisibility);

    // Deferred a tick so React's dev double-mount doesn't open two camera streams.
    const timer = window.setTimeout(openCamera, 0);

    return () => {
      cancelled = true;
      aimingRef.current = false;
      window.clearTimeout(timer);
      window.clearTimeout(returnCheck);
      window.clearTimeout(mutedCheck);
      video.removeEventListener('resize', onResize);
      document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(frame);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, [capture, warmUpMs]);

  /** A photo from too far away comes back from the server: the shopper is asked to come closer before it is taken. */
  const tapButton = () => {
    if (!tapTooFar(gateRef.current, performance.now())) {
      void capture(true);
      return;
    }
    heldTapsRef.current += 1;
    setHint(AIM_HINT.too_far);
    setAskedCloser(true);
  };

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    if (await setTorch(track, !torchOn)) {
      torchOnRef.current = !torchOn;
      setTorchOn(!torchOn);
    } else setTorchAvailable(false);
  };

  const closer = askedCloser && status.kind === 'aiming';
  return (
    <div>
      {retake && <RetakeNote hint={retake} />}
      <div className="relative grid aspect-square w-full place-items-center overflow-hidden rounded-2xl bg-shade">
        <video
          ref={videoRef}
          muted
          playsInline
          aria-label="Camera preview"
          style={{ transform: `scale(${enlarge})` }}
          className={cx('absolute inset-0 h-full w-full object-cover', status.kind === 'starting' && 'invisible')}
        />
        {/* As large as a SecureCode at the right distance. */}
        <ScanReticle className={cx('h-[44%] w-[44%]', box && 'opacity-40')} />
        {box && status.kind !== 'starting' && <CodeBox box={box} ready={ready || status.kind !== 'aiming'} />}
        <p
          aria-live="polite"
          className={cx(
            'absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 to-transparent px-4 text-center text-white',
            closer ? 'pb-4 pt-14 text-[1.5rem] font-semibold leading-tight' : 'pb-3 pt-8 text-[0.8rem] font-medium',
          )}
        >
          {status.kind === 'aiming' ? hint : STEP[status.kind]}
          {closer && <span className="mt-1 block text-[0.85rem] font-medium">The photo is taken by itself when you are close enough</span>}
        </p>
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
          onClick={tapButton}
          disabled={status.kind !== 'aiming'}
          aria-label="Take photo now"
          className={cx(TOOL_BUTTON, 'h-[58px] w-[58px] border-2 border-ink')}
        >
          <Camera size={24} aria-hidden="true" />
        </button>
        {/* As wide as the flashlight, so the camera button sits in the middle. */}
        <span aria-hidden="true" className="w-[46px]" />
      </div>
      <p className="mt-2 text-center text-[0.76rem] text-muted">
        {decoder === 'failed'
          ? 'Fit the SecureCode in the frame and tap the button.'
          : 'It takes the photo by itself when the box turns solid. Or tap the button.'}
      </p>
    </div>
  );
}
