import { isIPhone } from './phoneCamera';

/**
 * How this phone photographs a SecureCode. One way for the whole visit, chosen before the scan screen
 * is drawn, so a live scanner and the phone's own camera are never offered together.
 *
 * - live: a viewfinder in the page that takes the camera's own still photo by itself
 *   (ImageCapture.takePhoto: Android Chrome, Safari from iOS 18.4). The video is only for aiming.
 * - camera: one button that opens the phone's own camera, in any browser that can't take a sharp still:
 *   a video frame washes out colour much as a copier does, so a label is never judged a copy from one.
 *
 * An iPhone is always live (owner, 2 Jan 2027): its own camera is never opened. When it gives no photo, the
 * sharp picture of the live video is sent instead, and noted as one.
 */
export type CaptureMode = 'live' | 'camera';

/** A still that takes longer than this, retry included, is given up. (0.4-2 s on the phones tried.) */
export const STILL_TIMEOUT_MS = 6000;
/** The same on an iPhone, which has another picture ready to send. */
const IPHONE_STILL_TIMEOUT_MS = 4000;
/** Wait before asking again after the camera refused a photo: it is often only busy focusing. */
const STILL_RETRY_MS = 300;
/** An iPhone reconfigures its camera for a photo and needs longer to be ready for the next. */
const IPHONE_RETRY_MS = 500;
/** The video stream is only for aiming, so 1080p is enough and much lighter for an old phone. */
const STREAM = { width: 1920, height: 1080 };
/**
 * An iPhone's video is as large as its photo. Safari takes a photo in the mode the camera is running in; for a
 * larger one it stops the video, puts the camera in another mode, and back again (WebKit's
 * RealtimeVideoCaptureSource::takePhoto). With a 1080p video every scan of the iPhone tried (iOS 18.7, 28 Dec
 * and 2 Jan) ended without a photo. Every iPhone since 2015 has this size.
 */
const IPHONE_STREAM = { width: 4032, height: 3024 };
const PHONE_CAMERA_KEY = 'scanner.phoneCamera';
const STILL_FAILED_KEY = 'scanner.stillFailed';
/** An iPhone that gave no photo this many times in a visit isn't asked again: each time costs seconds. */
const MAX_STILL_FAILURES = 2;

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

/** An iPhone's photo or video this long has the 11 px per cell the server needs, at the distance the scanner asks for. */
const REAL_PHOTO_PX = 3000;

interface PhotoSize {
  imageWidth?: number;
  imageHeight?: number;
}

/**
 * The size to ask an iPhone for, by width and height together: the running video's own, so that the camera
 * stays in its mode. Only when the video came out small is the camera asked to change for the photo.
 */
function iphonePhotoSize(track: MediaStreamTrack): PhotoSize {
  const { width = 0, height = 0 } = typeof track.getSettings === 'function' ? track.getSettings() : {};
  const long = Math.max(width, height);
  return long >= REAL_PHOTO_PX
    ? { imageWidth: long, imageHeight: Math.min(width, height) }
    : { imageWidth: IPHONE_STREAM.width, imageHeight: IPHONE_STREAM.height };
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

/** The live scanner didn't work on this phone: its own camera takes the photos for the rest of the visit. (Not on an iPhone.) */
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
  if (isIPhone()) return 'live';
  return !grabberClass() || phoneCameraPreferred() ? 'camera' : 'live';
}

function stillFailures(): number {
  try {
    return Number(sessionStorage.getItem(STILL_FAILED_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Keeps count of the photos this iPhone did not give, for the visit. One that came starts the count again. */
export function countStill(came: boolean): void {
  try {
    if (came) sessionStorage.removeItem(STILL_FAILED_KEY);
    else sessionStorage.setItem(STILL_FAILED_KEY, String(stillFailures() + 1));
  } catch {
    // Storage blocked: the phone is simply asked again next time.
  }
}

/** Whether asking this phone for a photo is worth the wait. */
export const stillWorthAsking = (): boolean => !isIPhone() || (canTakeStill() && stillFailures() < MAX_STILL_FAILURES);

/**
 * A full-resolution still from the camera, or null when it can't give one. `onFailure` is told why, in one
 * word for the scan log: nobody can look over the shoulder of a shopper whose phone gives no photo.
 */
export async function takeStill(
  track: MediaStreamTrack,
  timeoutMs = isIPhone() ? IPHONE_STILL_TIMEOUT_MS : STILL_TIMEOUT_MS,
  onFailure?: (why: string) => void,
): Promise<Blob | null> {
  const Grabber = grabberClass();
  if (!Grabber) {
    onFailure?.('not_offered');
    return null;
  }
  const iphone = isIPhone();
  let timer = 0;
  let why = 'empty';
  try {
    const timeout = new Promise<null>((resolve) => {
      timer = window.setTimeout(() => {
        why = 'timeout';
        resolve(null);
      }, timeoutMs);
    });
    const grabber = new Grabber(track);
    const shoot = async (again = false): Promise<Blob> => {
      // The second time without a size: Safari then gives the one its camera is running in.
      if (iphone) return again ? grabber.takePhoto() : grabber.takePhoto(iphonePhotoSize(track));
      const caps = await grabber.getPhotoCapabilities?.().catch(() => undefined);
      const width = stillWidth(caps?.imageWidth);
      const size = width === null ? null : { imageWidth: width };
      if (size === null) return grabber.takePhoto();
      // A size the camera turns down is not worth losing the photo over.
      return grabber.takePhoto(size).catch(() => grabber.takePhoto());
    };
    const retry = async (): Promise<Blob> => {
      await new Promise((resolve) => window.setTimeout(resolve, iphone ? IPHONE_RETRY_MS : STILL_RETRY_MS));
      return shoot(true);
    };
    const photo = await Promise.race([shoot().catch(retry), timeout]);
    if (photo && photo.size > 0) return photo;
  } catch (error) {
    // Refused twice.
    why = error instanceof DOMException ? error.name : 'refused';
  } finally {
    window.clearTimeout(timer);
  }
  onFailure?.(why);
  return null;
}

/**
 * Whether an iPhone's photo is as large as its camera's. Safari falls back to a small one when it can't give
 * the size asked for, and a label in it is too small to read.
 */
export async function isRealPhoto(photo: Blob): Promise<boolean> {
  if (!isIPhone() || typeof createImageBitmap !== 'function') return true;
  try {
    const picture = await createImageBitmap(photo);
    const long = Math.max(picture.width, picture.height);
    picture.close();
    return long >= REAL_PHOTO_PX;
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
  const { width, height } = isIPhone() ? IPHONE_STREAM : STREAM;
  const wanted = { width: { ideal: width }, height: { ideal: height } };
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
