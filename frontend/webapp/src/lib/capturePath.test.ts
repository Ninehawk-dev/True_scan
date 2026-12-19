import { afterEach, describe, expect, it, vi } from 'vitest';
import { cameraControls, choosePath, chooseZoom, STILL_WIDTH, stillWidth, streamSize, takeStill } from './capturePath';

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  sessionStorage.clear();
});

describe('choosing where the photo comes from', () => {
  it('takes camera stills where the browser can, and video frames elsewhere', () => {
    vi.stubGlobal('ImageCapture', undefined);
    expect(choosePath()).toBe('frame');
    stubGrabber(() => Promise.resolve(new Blob(['x'])));
    expect(choosePath()).toBe('still');
  });

  it('asks for a light stream when the still carries the detail, and the most the camera gives otherwise', () => {
    expect(streamSize('still')).toEqual({ width: 1920, height: 1080 });
    expect(streamSize('frame')).toEqual({ width: 3840, height: 2160 });
  });

  it('returns the still the camera took', async () => {
    const photo = new Blob(['jpeg'], { type: 'image/jpeg' });
    stubGrabber(() => Promise.resolve(photo));
    expect(await takeStill(track())).toBe(photo);
    expect(choosePath()).toBe('still');
  });

  it('gives up on a still that fails, and keeps to frames for the rest of the visit', async () => {
    stubGrabber(() => Promise.reject(new DOMException('no', 'UnknownError')));
    expect(await takeStill(track())).toBeNull();
    expect(choosePath()).toBe('frame');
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
    expect(choosePath()).toBe('frame');
  });
});

describe('camera controls', () => {
  it('reads zoom, focus and torch where the camera offers them', () => {
    const controls = cameraControls(track({ zoom: { min: 1, max: 8 }, focusMode: ['manual', 'continuous'], torch: true }));
    expect(controls).toEqual({ zoom: { min: 1, max: 8, step: undefined }, focusMode: ['manual', 'continuous'], torch: true });
    expect(cameraControls(track())).toEqual({ zoom: undefined, focusMode: undefined, torch: false });
  });

  it('zooms to 2x only where the camera reaches it', () => {
    expect(chooseZoom({ zoom: { min: 1, max: 10 } })).toBe(2);
    expect(chooseZoom({ zoom: { min: 1, max: 1.5 } })).toBeNull();
    expect(chooseZoom({})).toBeNull();
  });
});
