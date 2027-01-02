import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cameraControls,
  captureMode,
  countStill,
  isRealPhoto,
  lensNumber,
  openBackCamera,
  preferPhoneCamera,
  STILL_WIDTH,
  stillWidth,
  stillWorthAsking,
  takeStill,
} from './capturePath';

const track = (capabilities: Record<string, unknown> = {}) =>
  ({ getCapabilities: () => capabilities }) as unknown as MediaStreamTrack;

function stubGrabber(takePhoto: () => Promise<Blob>) {
  vi.stubGlobal(
    'ImageCapture',
    class {
      takePhoto = takePhoto;
    },
  );
}

const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', maxTouchPoints: 5 };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('one way of taking the photo per phone', () => {
  it('scans live where the browser can take a real photo, and uses the phone camera elsewhere', () => {
    vi.stubGlobal('ImageCapture', undefined);
    expect(captureMode()).toBe('camera');
    stubGrabber(() => Promise.resolve(new Blob(['x'])));
    expect(captureMode()).toBe('live');
  });

  // The owner, 2 Jan 2027: the live scanner on an iPhone, never its camera.
  it('is always live on an iPhone, whatever its browser offers and whatever failed before', () => {
    vi.stubGlobal('navigator', IPHONE);
    vi.stubGlobal('ImageCapture', undefined);
    expect(captureMode()).toBe('live');
    stubGrabber(() => Promise.resolve(new Blob(['x'])));
    preferPhoneCamera();
    expect(captureMode()).toBe('live');
  });

  it('keeps to the phone camera for the visit once the live scanner has failed', () => {
    stubGrabber(() => Promise.resolve(new Blob(['x'])));
    preferPhoneCamera();
    expect(captureMode()).toBe('camera');
  });
});

describe('taking the photo in the page', () => {
  it('returns the still the camera took', async () => {
    const photo = new Blob(['jpeg'], { type: 'image/jpeg' });
    stubGrabber(() => Promise.resolve(photo));
    expect(await takeStill(track())).toBe(photo);
  });

  it('asks once more when the camera refuses, and gives up after that', async () => {
    const photo = new Blob(['jpeg'], { type: 'image/jpeg' });
    const busyOnce = vi.fn<() => Promise<Blob>>().mockRejectedValueOnce(new DOMException('busy', 'UnknownError')).mockResolvedValue(photo);
    stubGrabber(busyOnce);
    expect(await takeStill(track())).toBe(photo);
    expect(busyOnce).toHaveBeenCalledTimes(2);

    const never = vi.fn(() => Promise.reject(new DOMException('no', 'UnknownError')));
    stubGrabber(never);
    expect(await takeStill(track())).toBeNull();
    expect(never).toHaveBeenCalledTimes(2);
  });

  it('asks for a still of about 12 MP, not whatever size the camera lists first', async () => {
    const takePhoto = vi.fn((settings?: { imageWidth?: number }) =>
      Promise.resolve(new Blob([String(settings?.imageWidth ?? 'default')])),
    );
    vi.stubGlobal(
      'ImageCapture',
      class {
        takePhoto = takePhoto;
        getPhotoCapabilities = () => Promise.resolve({ imageWidth: { min: 640, max: 8160 } });
      },
    );
    await takeStill(track());
    expect(takePhoto).toHaveBeenCalledWith({ imageWidth: STILL_WIDTH });
  });

  it('takes the default size when the camera refuses the one asked for', async () => {
    const takePhoto = vi.fn((settings?: { imageWidth?: number }) =>
      settings ? Promise.reject(new DOMException('size', 'OverconstrainedError')) : Promise.resolve(new Blob(['ok'])),
    );
    vi.stubGlobal(
      'ImageCapture',
      class {
        takePhoto = takePhoto;
        getPhotoCapabilities = () => Promise.resolve({ imageWidth: { min: 640, max: 4000 } });
      },
    );
    expect(await takeStill(track())).not.toBeNull();
    expect(takePhoto).toHaveBeenCalledTimes(2);
  });

  it('keeps the still width inside what the camera offers', () => {
    expect(stillWidth({ min: 640, max: 3000 })).toBe(3000);
    expect(stillWidth({ min: 640, max: 9000 })).toBe(STILL_WIDTH);
    expect(stillWidth({ min: 5000, max: 9000 })).toBe(5000);
    expect(stillWidth(undefined)).toBeNull();
  });

  it('gives up on a still that takes too long', async () => {
    vi.useFakeTimers();
    stubGrabber(() => new Promise<Blob>(() => undefined));
    const pending = takeStill(track(), 3000);
    await vi.advanceTimersByTimeAsync(3000);
    expect(await pending).toBeNull();
  });
});

describe('a photo from an iPhone', () => {
  const videoOf = (width: number, height: number) => ({ getSettings: () => ({ width, height }) }) as unknown as MediaStreamTrack;
  const photoOf = (width: number, height: number) => vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width, height, close: () => undefined }));
  beforeEach(() => vi.stubGlobal('navigator', IPHONE));

  it('counts only when it has enough px for a label, even if it is as large as the video', async () => {
    photoOf(4032, 3024);
    expect(await isRealPhoto(new Blob(['x']))).toBe(true);
    photoOf(1920, 1080);
    expect(await isRealPhoto(new Blob(['x']))).toBe(false);
  });

  it('comes from a video of its own size, so that the camera never changes its mode for it', async () => {
    const getUserMedia = vi.fn(() => Promise.resolve({ getVideoTracks: () => [], getTracks: () => [] }));
    vi.stubGlobal('navigator', { ...IPHONE, mediaDevices: { getUserMedia } });
    await openBackCamera();
    expect(getUserMedia).toHaveBeenCalledWith({
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
      audio: false,
    });

    const takePhoto = vi.fn((_asked?: object) => Promise.resolve(new Blob(['x'])));
    stubGrabber(takePhoto);
    await takeStill(videoOf(2160, 3840));
    expect(takePhoto).toHaveBeenLastCalledWith({ imageWidth: 3840, imageHeight: 2160 });
    // A phone that gave only a small video is asked for the large photo all the same.
    await takeStill(videoOf(1080, 1920));
    expect(takePhoto).toHaveBeenLastCalledWith({ imageWidth: 4032, imageHeight: 3024 });
  });

  it('is asked for once more without a size when the first is refused, and the reason is told', async () => {
    const takePhoto = vi.fn((_asked?: object) => Promise.reject(new DOMException('no', 'InvalidStateError')));
    stubGrabber(takePhoto);
    const why = vi.fn();
    expect(await takeStill(videoOf(3024, 4032), undefined, why)).toBeNull();
    expect(takePhoto.mock.calls).toEqual([[{ imageWidth: 4032, imageHeight: 3024 }], []]);
    expect(why).toHaveBeenCalledExactlyOnceWith('InvalidStateError');

    vi.useFakeTimers();
    stubGrabber(() => new Promise<Blob>(() => undefined));
    const stuck = takeStill(videoOf(3024, 4032), undefined, why);
    await vi.advanceTimersByTimeAsync(4000);
    expect(await stuck).toBeNull();
    expect(why).toHaveBeenLastCalledWith('timeout');
  });

  it('is not waited for any more in this visit once it failed twice, until one comes', () => {
    stubGrabber(() => Promise.resolve(new Blob(['x'])));
    countStill(false);
    expect(stillWorthAsking()).toBe(true);
    countStill(false);
    expect(stillWorthAsking()).toBe(false);
    countStill(true);
    expect(stillWorthAsking()).toBe(true);
    vi.stubGlobal('ImageCapture', undefined);
    expect(stillWorthAsking()).toBe(false);
  });
});

describe('camera controls', () => {
  it('reads zoom, focus and torch where the camera offers them', () => {
    const controls = cameraControls(track({ zoom: { min: 1, max: 8 }, focusMode: ['manual', 'continuous'], torch: true }));
    expect(controls).toEqual({ zoom: { min: 1, max: 8, step: undefined }, focusMode: ['manual', 'continuous'], torch: true });
    expect(cameraControls(track())).toEqual({ zoom: undefined, focusMode: undefined, torch: false });
  });

  it('names the lens for the scan log when the browser does', () => {
    expect(lensNumber({ label: 'camera2 0, facing back' } as MediaStreamTrack)).toBe('0');
    expect(lensNumber({ label: 'Back Camera' } as MediaStreamTrack)).toBeNull();
    expect(lensNumber({} as MediaStreamTrack)).toBeNull();
  });
});
