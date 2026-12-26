/**
 * Where the photo sent to the engine comes from. The live video is only for aiming: a video frame is
 * the worst picture a phone camera makes, and its still photo the best (full sensor, real autofocus,
 * the maker's own processing), even on an old phone whose video stream is small.
 *
 * - still: ImageCapture.takePhoto(), where the browser has it (Android Chrome; Safari from iOS 18.4).
 * - frame: the sharpest steady frame of a short burst, everywhere else (iPhone browsers). Camera zoom,
 *   where offered, lets the phone stay far enough back to focus. Good enough for a classic label only:
 *   video washes out colour much as a copier does, so a colour label is never judged from it.
 * The phone's own camera app (a file input) is the third way: for every colour label on the frame path,
 * and offered after retakes on the still path.
 */

export type CapturePath = 'still' | 'frame';

/** A still that takes longer than this is abandoned for a video frame, and the phone keeps to frames. */
export const STILL_TIMEOUT_MS = 3000;
const STILL_FAILED_KEY = 'scanner.stillFailed';

interface PhotoRange {
  min?: number;
  max?: number;
}
interface PhotoGrabber {
  takePhoto(settings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
  getPhotoCapabilities?: () => Promise<{ imageWidth?: PhotoRange; imageHeight?: PhotoRange }>;
}

/**
 * Width of the still to ask for. Chrome otherwise takes the first size the camera lists, which is not
 * always the largest; and a 50 MP still decodes to about 200 MB, more than a low-end phone can spare.
 * About 12 MP is the sensor's own binned output on most phones and gives a 7.5 mm label 12+ px per cell.
 */
export const STILL_WIDTH = 4096;

/** The still width to request from what the camera offers, or null to let the browser choose. */
export function stillWidth(range: PhotoRange | undefined): number | null {
  if (!range || typeof range.max !== 'number' || range.max <= 0) return null;
  return Math.max(range.min ?? 0, Math.min(range.max, STILL_WIDTH));
}
type PhotoGrabberConstructor = new (track: MediaStreamTrack) => PhotoGrabber;

/** Camera controls some browsers offer beyond the standard track capabilities. */
export interface CameraControls {
  zoom?: { min: number; max: number; step?: number };
  focusMode?: string[];
  torch?: boolean;
}

function grabberClass(): PhotoGrabberConstructor | null {
  const candidate: unknown = (globalThis as { ImageCapture?: unknown }).ImageCapture;
  return typeof candidate === 'function' ? (candidate as PhotoGrabberConstructor) : null;
}

function stillFailedBefore(): boolean {
  try {
    return sessionStorage.getItem(STILL_FAILED_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberStillFailed(): void {
  try {
    sessionStorage.setItem(STILL_FAILED_KEY, '1');
  } catch {
    // Private mode: the fallback still happens, just once per page.
  }
}

/** The path for this session: still photos where the browser can take them and they haven't failed. */
export function choosePath(): CapturePath {
  return grabberClass() && !stillFailedBefore() ? 'still' : 'frame';
}

/** Whether a label must be photographed with the phone's own camera: a colour label where only video is on offer. */
export function needsCameraApp(path: CapturePath, colour: boolean): boolean {
  return path === 'frame' && colour;
}

/**
 * The video stream to ask for. On the still path the stream is only for aiming, so 1080p is enough and
 * much lighter for an old phone; on the frame path the frame is the photo, so the most the camera gives.
 */
export function streamSize(path: CapturePath): { width: number; height: number } {
  return path === 'still' ? { width: 1920, height: 1080 } : { width: 3840, height: 2160 };
}

/** A full-resolution still from the camera, or null (and the phone keeps to frames from now on). */
export async function takeStill(track: MediaStreamTrack, timeoutMs = STILL_TIMEOUT_MS): Promise<Blob | null> {
  const Grabber = grabberClass();
  if (!Grabber) return null;
  let timer = 0;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), timeoutMs);
    });
    const grabber = new Grabber(track);
    const shoot = async (): Promise<Blob> => {
      const caps = await grabber.getPhotoCapabilities?.().catch(() => undefined);
      const width = stillWidth(caps?.imageWidth);
      if (width === null) return grabber.takePhoto();
      // A size the camera turns down is not worth losing the photo over.
      return grabber.takePhoto({ imageWidth: width }).catch(() => grabber.takePhoto());
    };
    const photo = await Promise.race([shoot(), timeout]);
    if (photo && photo.size > 0) return photo;
  } catch {
    // Falls through to the frame path.
  } finally {
    window.clearTimeout(timer);
  }
  rememberStillFailed();
  return null;
}

export function cameraControls(track: MediaStreamTrack): CameraControls {
  if (typeof track.getCapabilities !== 'function') return {};
  const caps = track.getCapabilities() as MediaTrackCapabilities & CameraControls;
  const zoom = caps.zoom && typeof caps.zoom.max === 'number' ? { min: caps.zoom.min ?? 1, max: caps.zoom.max, step: caps.zoom.step } : undefined;
  return { zoom, focusMode: Array.isArray(caps.focusMode) ? caps.focusMode : undefined, torch: 'torch' in caps };
}

/**
 * Whether a lens can photograph a small label: it focuses by itself, or it is the main lens (the one with
 * the torch). A browser that says nothing about its lens is taken at its word.
 */
export function canFocus(track: MediaStreamTrack): boolean {
  if (typeof track.getCapabilities !== 'function') return true;
  const controls = cameraControls(track);
  return Boolean(controls.torch) || Boolean(controls.focusMode?.includes('continuous'));
}

/** How many other back lenses are tried when the first one can't focus. */
const MAX_LENSES = 3;
const stopAll = (stream: MediaStream) => stream.getTracks().forEach((track) => track.stop());
/** The back lens that could focus, once it had to be looked for. */
let goodLens: string | null = null;

/**
 * The back camera, on a lens that can focus where the phone has one. Phones with several back lenses
 * don't always give the browser the main one: a wide or macro lens with fixed focus photographs a label
 * blurred at any distance (26 Dec, one Android phone), and a blurred original reads like a copy. Only one
 * camera can be open at a time on many phones, so each is closed before the next is tried.
 */
export async function openBackCamera(size: { width: number; height: number }): Promise<MediaStream> {
  const { mediaDevices } = navigator;
  const wanted = { width: { ideal: size.width }, height: { ideal: size.height } };
  const open = (lens: MediaTrackConstraints) => mediaDevices.getUserMedia({ video: { ...lens, ...wanted }, audio: false });
  const byId = (deviceId: string) => open({ deviceId: { exact: deviceId } }).catch(() => null);
  const anyBack = () => open({ facingMode: { ideal: 'environment' } });

  if (goodLens) {
    const known = await byId(goodLens);
    if (known) return known;
    goodLens = null;
  }
  const first = await anyBack();
  const track = first.getVideoTracks()[0];
  if (!track || canFocus(track) || typeof mediaDevices.enumerateDevices !== 'function') return first;

  const current = track.getSettings().deviceId;
  const lenses = (await mediaDevices.enumerateDevices().catch(() => []))
    .filter((d) => d.kind === 'videoinput' && d.deviceId && d.deviceId !== current && /back|rear|environment/i.test(d.label))
    .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
    .slice(0, MAX_LENSES);
  if (lenses.length === 0) return first;
  stopAll(first);
  for (const { deviceId } of lenses) {
    const other = await byId(deviceId);
    if (!other) continue;
    const lens = other.getVideoTracks()[0];
    if (lens && canFocus(lens)) {
      goodLens = deviceId;
      return other;
    }
    stopAll(other);
  }
  return anyBack();
}

/** Applies one camera control, quietly: not every camera takes every setting. */
export async function applyControl(track: MediaStreamTrack, control: Record<string, unknown>): Promise<boolean> {
  try {
    await track.applyConstraints({ advanced: [control as MediaTrackConstraintSet] });
    return true;
  } catch {
    return false;
  }
}

/** Switches the torch; false when the camera refuses. */
export function setTorch(track: MediaStreamTrack, on: boolean): Promise<boolean> {
  return applyControl(track, { torch: on });
}

/** The track's current zoom, or 1. */
export function currentZoom(track: MediaStreamTrack): number {
  const settings = (typeof track.getSettings === 'function' ? track.getSettings() : {}) as MediaTrackSettings & { zoom?: number };
  return typeof settings.zoom === 'number' && settings.zoom > 0 ? settings.zoom : 1;
}

/**
 * Zoom on the frame path. A main lens can't focus on a 7.5 mm label held close, so phones are held
 * back and the label is small in the video. At 2x the phone stays at a distance it can focus at, and
 * the stream is drawn from the middle of the sensor instead of being shrunk from all of it, so more
 * of the sensor's real pixels land on the label (about 1.5x more on a 12 MP sensor with a 4K stream,
 * and a true second lens on phones that switch to one). Past 2x a digital crop only scales up, and that
 * can't be told from the video, so the zoom stops there.
 */
export const ZOOM = 2;

/** The zoom to use, or null when the camera offers none. */
export function chooseZoom(controls: CameraControls): number | null {
  const zoom = controls.zoom;
  if (!zoom || zoom.max < ZOOM) return null;
  return ZOOM;
}
