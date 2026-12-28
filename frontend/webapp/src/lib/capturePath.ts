import { isIPhone } from './phoneCamera';

/**
 * How this phone photographs a SecureCode. One way for the whole visit, chosen before the scan screen
 * is drawn, so a live scanner and the phone's own camera are never offered together.
 *
 * - live: a viewfinder in the page that takes the camera's own still photo by itself
 *   (ImageCapture.takePhoto: Android Chrome, Safari from iOS 18.4). The video is only for aiming.
 * - camera: one button that opens the phone's own camera, in any browser that can't take a sharp still:
 *   a video frame washes out colour much as a copier does, so a label is never judged from one.
 */
export type CaptureMode = 'live' | 'camera';

/** A still that takes longer than this, retry included, is given up. (0.4-2 s on the phones tried.) */
export const STILL_TIMEOUT_MS = 6000;
/** Wait before asking again after the camera refused a photo: it is often only busy focusing. */
const STILL_RETRY_MS = 300;
/** An iPhone reconfigures its camera for a photo and needs longer to be ready for the next. */
const IPHONE_RETRY_MS = 500;
/** The video stream is only for aiming, so 1080p is enough and much lighter for an old phone. */
const STREAM = { width: 1920, height: 1080 };
const PHONE_CAMERA_KEY = 'scanner.phoneCamera';

/** Why the live scanner can't take the photo here. `busy` may pass; the others stay for the visit. */
export type LiveProblem = 'denied' | 'no_camera' | 'no_focus' | 'still_failed' | 'busy';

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

interface PhotoSize {
  imageWidth?: number;
  imageHeight?: number;
}

/**
 * The size to ask this phone for. Safari chooses the photo by width and height together, and gives the
 * smallest it has when either is missing, so an iPhone is asked for both, as its 4:3 sensor has them.
 */
export function photoSize(caps: { imageWidth?: PhotoRange; imageHeight?: PhotoRange } | undefined, iphone: boolean): PhotoSize | null {
  const width = stillWidth(caps?.imageWidth);
  if (width === null) return null;
  if (!iphone) return { imageWidth: width };
  const tallest = caps?.imageHeight?.max;
  const height = Math.round((width * 3) / 4);
  return { imageWidth: width, imageHeight: tallest ? Math.min(height, tallest) : height };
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

function phoneCameraPreferred(): boolean {
  try {
    return sessionStorage.getItem(PHONE_CAMERA_KEY) === '1';
  } catch {
    return false;
  }
}

/** The live scanner didn't work on this phone: its own camera takes the photos for the rest of the visit. */
export function preferPhoneCamera(): void {
  try {
    sessionStorage.setItem(PHONE_CAMERA_KEY, '1');
  } catch {
    // Private mode: the switch still happens, just once per scan screen.
  }
}

/** Whether this browser offers a way to take a photo from the live camera. */
export const canTakeStill = (): boolean => grabberClass() !== null;

/** The way this phone takes the photo. */
export function captureMode(): CaptureMode {
  return !grabberClass() || phoneCameraPreferred() ? 'camera' : 'live';
}

/** A full-resolution still from the camera, or null when it can't give one. */
export async function takeStill(track: MediaStreamTrack, timeoutMs = STILL_TIMEOUT_MS): Promise<Blob | null> {
  const Grabber = grabberClass();
  if (!Grabber) return null;
  const iphone = isIPhone();
  let timer = 0;
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => resolve(null), timeoutMs);
    });
    const grabber = new Grabber(track);
    const shoot = async (): Promise<Blob> => {
      const caps = await grabber.getPhotoCapabilities?.().catch(() => undefined);
      const size = photoSize(caps, iphone);
      if (size === null) return grabber.takePhoto();
      // A size the camera turns down is not worth losing the photo over.
      return grabber.takePhoto(size).catch(() => grabber.takePhoto());
    };
    const retry = async (): Promise<Blob> => {
      await new Promise((resolve) => window.setTimeout(resolve, iphone ? IPHONE_RETRY_MS : STILL_RETRY_MS));
      return shoot();
    };
    const photo = await Promise.race([shoot().catch(retry), timeout]);
    if (photo && photo.size > 0) return photo;
  } catch {
    // Refused twice.
  } finally {
    window.clearTimeout(timer);
  }
  return null;
}

/** A photo no larger than this many times the video is a video picture under another name. */
const REAL_PHOTO = 1.2;

/**
 * Whether a photo is a real one. Safari falls back to the smallest size it has when it can't give the one
 * asked for, and a photo of the video's own size is no better for reading colours than the video.
 */
export async function isRealPhoto(photo: Blob, track: MediaStreamTrack): Promise<boolean> {
  if (!isIPhone() || typeof createImageBitmap !== 'function' || typeof track.getSettings !== 'function') return true;
  const { width = 0, height = 0 } = track.getSettings();
  try {
    const picture = await createImageBitmap(photo);
    const long = Math.max(picture.width, picture.height);
    picture.close();
    return long > Math.max(width, height) * REAL_PHOTO;
  } catch {
    return false;
  }
}

/** Which lens a photo came from, for the scan log: "0" for Chrome's "camera2 0, facing back". */
export function lensNumber(track: MediaStreamTrack): string | null {
  return /^camera2? (\d+)/i.exec(track.label ?? '')?.[1] ?? null;
}
export function cameraControls(track: MediaStreamTrack): CameraControls {
  if (typeof track.getCapabilities !== 'function') return {};
  const caps = track.getCapabilities() as MediaTrackCapabilities & CameraControls;
  const zoom = caps.zoom && typeof caps.zoom.max === 'number' ? { min: caps.zoom.min ?? 1, max: caps.zoom.max, step: caps.zoom.step } : undefined;
  return { zoom, focusMode: Array.isArray(caps.focusMode) ? caps.focusMode : undefined, torch: 'torch' in caps };
}

/**
 * Whether a lens can photograph a small label: it focuses by itself, or it is the main lens (the one with
 * the torch). A browser that says nothing about its lens (Safari never does) is taken at its word.
 */
export function canFocus(track: MediaStreamTrack): boolean {
  if (typeof track.getCapabilities !== 'function' || isIPhone()) return true;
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
export async function openBackCamera(): Promise<MediaStream> {
  const { mediaDevices } = navigator;
  const wanted = { width: { ideal: STREAM.width }, height: { ideal: STREAM.height } };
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
