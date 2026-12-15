/**
 * The seal bench's own camera.
 *
 * Deliberately not the scanner's capture component: that one takes a still and leaves, and
 * this flow needs the stream to stay live after the photo so the strip can be read while the
 * pattern is away being checked. One stream serves both — a frame grabbed for the pattern,
 * then frames read for the seal — so the phone never has to reopen the camera mid-flow.
 *
 * Frames are read a few times a second rather than every frame. The measurement is cheap
 * enough to run live, but not so cheap that it should fight the preview for the main thread.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { measure, type Measurement } from './measure';

/** A reading, plus the size of the frame it came from, so markers can be placed on screen. */
export interface FrameReading {
  reading: Measurement;
  frame: { width: number; height: number };
  /**
   * The picture the measurement actually worked on.
   *
   * The bench exists to be debugged, and it used to keep only numbers — so a read that
   * failed on a real label left nothing anyone could look at, and the only way to find out
   * what the camera saw was to guess. This is exactly the frame that was measured, at the
   * size it was measured, and it goes no further than the phone unless someone sends it on.
   */
  picture?: string;
}

/** Turn a still image into the grey frame the measurement expects. */
async function greyFrom(blob: Blob): Promise<{ grey: Uint8ClampedArray; width: number; height: number; picture?: string } | null> {
  const bitmap = await createImageBitmap(blob).catch(() => null);
  if (!bitmap) return null;
  const scale = Math.min(1, PHOTO_WIDTH / bitmap.width);
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const node = document.createElement('canvas');
  node.width = width;
  node.height = height;
  const ctx = node.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close?.();
  const { data } = ctx.getImageData(0, 0, width, height);
  const grey = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    grey[p] = ((data[i] as number) * 299 + (data[i + 1] as number) * 587 + (data[i + 2] as number) * 114) / 1000;
  }
  let picture: string | undefined;
  try {
    picture = node.toDataURL('image/jpeg', 0.82);
  } catch {
    picture = undefined;
  }
  return { grey, width, height, picture };
}

/** Read a photograph instead of the live camera, for when the camera will not do. */
export async function measurePhoto(blob: Blob): Promise<FrameReading | null> {
  const image = await greyFrom(blob);
  if (!image) return null;
  return {
    reading: measure(image.grey, image.width, image.height),
    frame: { width: image.width, height: image.height },
    picture: image.picture,
  };
}

export type CameraStatus = 'off' | 'starting' | 'live' | 'denied' | 'failed';

/** Frames per second to read. Enough to feel live, slack enough to leave the preview smooth. */
const READS_PER_SECOND = 4;
/**
 * Width the frame is scaled to before reading.
 *
 * The thinnest bar is three tenths of a millimetre. Across a 148 mm band that is a fifth of
 * one percent of the width, so every pixel thrown away here comes straight off the thing
 * being measured: at 960 those bars land near a single pixel and cannot be found at all.
 * Reading closer to the sensor's own resolution is the difference between a reading and a
 * refusal, and the measurement is cheap enough to afford it.
 */
const READ_WIDTH = 1600;

/**
 * Width a still photograph is read at.
 *
 * Higher than a live frame's, because a photograph is read once rather than several times a
 * second, and because it is the sharper picture to begin with: taken deliberately, held
 * still, with the phone's own focus and exposure settled. The thinnest bar is three tenths
 * of a millimetre, so every pixel kept here is one the measurement can use.
 */
const PHOTO_WIDTH = 2400;

export function useStripCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loopRef = useRef<number | null>(null);
  const [status, setStatus] = useState<CameraStatus>('off');
  const [error, setError] = useState<string | null>(null);
  const [torchAvailable, setTorchAvailable] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const canvas = () => {
    if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
    return canvasRef.current;
  };

  const stop = useCallback(() => {
    if (loopRef.current !== null) {
      window.clearTimeout(loopRef.current);
      loopRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    setTorchOn(false);
    setStatus('off');
  }, []);

  useEffect(() => stop, [stop]);

  /**
   * Attach the stream as soon as there is something to attach it to.
   *
   * The preview only exists once the screen has moved past its opening state, so the stream
   * can arrive before the element does. Doing this on every render rather than once at start
   * means the order of those two stops mattering.
   */
  useEffect(() => {
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => undefined);
    }
  });

  const start = useCallback(async () => {
    if (streamRef.current) return true;
    setStatus('starting');
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      const capabilities = track?.getCapabilities?.();
      setTorchAvailable(Boolean(capabilities && 'torch' in capabilities));
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }
      setStatus('live');
      return true;
    } catch (err) {
      const denied = err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
      setStatus(denied ? 'denied' : 'failed');
      setError(denied
        ? 'The camera is blocked for this site. Allow it in your browser settings, then try again.'
        : "Couldn't open the camera on this device.");
      return false;
    }
  }, []);

  /** Wait for the camera to actually have a picture, not just a stream. */
  const ready = useCallback(async (): Promise<HTMLVideoElement | null> => {
    const video = videoRef.current;
    if (!video) return null;
    if (video.videoWidth) return video;
    // A stream reports no size until the first frame decodes, which is a moment after it opens.
    for (let waited = 0; waited < 3000 && !video.videoWidth; waited += 100) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return video.videoWidth ? video : null;
  }, []);

  /** One frame as a JPEG, for the pattern check. The stream keeps running. */
  const grabStill = useCallback(async (): Promise<Blob | null> => {
    const video = await ready();
    if (!video) return null;
    const node = canvas();
    node.width = video.videoWidth;
    node.height = video.videoHeight;
    const ctx = node.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, node.width, node.height);
    return new Promise((resolve) => node.toBlob((blob) => resolve(blob), 'image/jpeg', 0.92));
  }, [ready]);

  /** One frame, read for the seal. Null when there is nothing to read yet. */
  const readOnce = useCallback((): FrameReading | null => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) return null;
    const node = canvas();
    const scale = Math.min(1, READ_WIDTH / video.videoWidth);
    node.width = Math.round(video.videoWidth * scale);
    node.height = Math.round(video.videoHeight * scale);
    const ctx = node.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, node.width, node.height);
    const { data } = ctx.getImageData(0, 0, node.width, node.height);
    const grey = new Uint8ClampedArray(node.width * node.height);
    for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
      // Rec. 601 luma: the bars are black on white, so any sensible grey will do.
      grey[p] = ((data[i] as number) * 299 + (data[i + 1] as number) * 587 + (data[i + 2] as number) * 114) / 1000;
    }
    return { reading: measure(grey, node.width, node.height), frame: { width: node.width, height: node.height } };
  }, []);

  /** Read the strip until the returned function is called. */
  const readStrip = useCallback((onReading: (frame: FrameReading) => void) => {
    if (loopRef.current !== null) window.clearTimeout(loopRef.current);
    let stopped = false;
    const tick = () => {
      if (stopped) return;
      const reading = readOnce();
      if (reading) onReading(reading);
      loopRef.current = window.setTimeout(tick, 1000 / READS_PER_SECOND);
    };
    tick();
    return () => {
      stopped = true;
      if (loopRef.current !== null) window.clearTimeout(loopRef.current);
      loopRef.current = null;
    };
  }, [readOnce]);

  /** The phone's light. Kept on across the handover, since the seal needs it as much. */
  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    const constraint = { torch: !torchOn } as MediaTrackConstraintSet & { torch: boolean };
    try {
      await track.applyConstraints({ advanced: [constraint] });
      setTorchOn((on) => !on);
    } catch {
      setTorchAvailable(false);
    }
  }, [torchOn]);

  return { videoRef, status, error, start, stop, grabStill, readStrip, torchAvailable, torchOn, toggleTorch };
}
