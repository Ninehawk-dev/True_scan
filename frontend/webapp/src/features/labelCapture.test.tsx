import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeCaptureNote } from '../lib/captureNote';
import { captureMode } from '../lib/capturePath';
import { LabelCapture } from './LabelCapture';
import { LabelPhoto } from './LabelPhoto';

/** What every look at the video finds: a colour label at the right size, sharp and well lit. */
const seen = vi.hoisted(() => ({ cellPx: 7.5, x: 250, sharpness: 0.7, brightness: 110, there: true }));
vi.mock('../lib/colourGuide', async (original) => ({
  ...(await original<typeof import('../lib/colourGuide')>()),
  // The video is 1920 x 1080: 933 of its px are searched, on a canvas of 640.
  locateColourLabel: (_data: unknown, size: number, cropPx: number) => {
    if (!seen.there) return { guide: { kind: 'none' }, cellPx: 0 };
    const cellPx = seen.cellPx * (size / cropPx);
    const box = { x0: seen.x, y0: 250, x1: seen.x + cellPx * 25.2, y1: 250 + cellPx * 25.2 };
    return { guide: { kind: 'ok', codePx: 200 }, box, square: box, cellPx };
  },
}));
// A frame that has gone to the reader's thread has nothing left to measure.
vi.mock('../lib/labelSharpness', () => ({
  labelSharpness: (data: Uint8ClampedArray) => (data.length > 0 ? seen.sharpness : 0),
  boxBrightness: (data: Uint8ClampedArray) => (data.length > 0 ? seen.brightness : 0),
}));
// Like the real one, the reader takes the frame's pixels away.
vi.mock('../lib/codeReader', () => ({
  createCodeReader: () => ({
    ready: Promise.resolve(),
    find: ({ data }: ImageData) => {
      structuredClone(data.buffer, { transfer: [data.buffer] });
      return Promise.resolve([]);
    },
  }),
}));

const track = { readyState: 'live', muted: false, stop: vi.fn() };
const ANDROID = { userAgent: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36', maxTouchPoints: 5 };
const getUserMedia = vi.fn(() => Promise.resolve({ getVideoTracks: () => [track], getTracks: () => [track] }));
const takePhoto = vi.fn(() => Promise.resolve(new Blob(['still'], { type: 'image/jpeg' })));

/** A bright, sharp, steady frame: a fine checkerboard. */
function frameData(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.fill((i + Math.floor(i / width)) % 2 ? 180 : 100, i * 4, i * 4 + 4);
  return { data, width, height };
}

beforeEach(() => {
  Object.assign(seen, { cellPx: 7.5, x: 250, sharpness: 0.7, brightness: 110, there: true });
  track.readyState = 'live';
  track.muted = false;
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', { ...ANDROID, mediaDevices: { getUserMedia } });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1920);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(1080);
  const context = { drawImage: vi.fn(), getImageData: (_x: number, _y: number, w: number, h: number) => frameData(w, h) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  getUserMedia.mockClear();
  takePhoto.mockReset().mockImplementation(() => Promise.resolve(new Blob(['still'], { type: 'image/jpeg' })));
  takeCaptureNote();
  sessionStorage.clear();
});

const useCamera = () => vi.stubGlobal('ImageCapture', class { takePhoto = takePhoto; });
const openCameraButton = () => screen.queryByRole('button', { name: /Open the camera|Choose a photo/ });
const liveView = () => screen.queryByLabelText('Camera preview');

describe('the live scanner (Android)', () => {
  beforeEach(useCamera);

  it('photographs a colour label by itself, and says which way it was taken', async () => {
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} />);
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 4500 });
    expect(takePhoto).toHaveBeenCalled();
    expect(takeCaptureNote()).toMatch(/^path=still auto phone=android gate=ready cell=7\.5 sharp=0\.70 light=110/);
  });

  it('draws a box round the label, broken until everything is right', async () => {
    seen.cellPx = 5.5;
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} />);
    expect(await screen.findByText('Move closer', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByTestId('code-box')).toHaveAttribute('data-ready', 'false');
    expect(takePhoto).not.toHaveBeenCalled();
    seen.cellPx = 7.5;
    await waitFor(() => expect(screen.getByTestId('code-box')).toHaveAttribute('data-ready', 'true'), { timeout: 3000 });
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 3000 });
  });

  it('draws no box when there is no label, and takes no photo of a blurred one', async () => {
    seen.there = false;
    render(<LabelCapture onCapture={vi.fn()} onUnavailable={vi.fn()} />);
    await screen.findByText('Point the camera at the SecureCode');
    expect(screen.queryByTestId('code-box')).toBeNull();
    Object.assign(seen, { there: true, sharpness: 0.2 });
    await screen.findByText('Focusing, hold still', undefined, { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(takePhoto).not.toHaveBeenCalled();
  });

  it('is not ready for a label that is searched but outside the enlarged picture', async () => {
    seen.x = 20;
    render(<LabelCapture onCapture={vi.fn()} onUnavailable={vi.fn()} />);
    expect(await screen.findByText('Fit the whole SecureCode in the frame', undefined, { timeout: 3000 })).toBeInTheDocument();
    expect(takePhoto).not.toHaveBeenCalled();
  });

  it('takes the photo on a tap even when the label is not in focus', async () => {
    seen.sharpness = 0.2;
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} />);
    await screen.findByText('Focusing, hold still', undefined, { timeout: 3000 });
    fireEvent.click(screen.getByRole('button', { name: 'Take photo now' }));
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 4500 });
    expect(takeCaptureNote()).toMatch(/^path=still tap .*gate=blurred/);
  });

  // 2 Jan: 8 of 11 photos were taken by hand from too far away, under the words "Move closer".
  it('answers a tap from too far away with "Move closer", and takes the photo by itself once close enough', async () => {
    seen.cellPx = 5.5;
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} />);
    await screen.findByText('Move closer', undefined, { timeout: 3000 });
    const button = screen.getByRole('button', { name: 'Take photo now' });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(await screen.findByText('The photo is taken by itself when you are close enough')).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(takePhoto).not.toHaveBeenCalled();
    seen.cellPx = 7.5;
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 4500 });
    expect(screen.queryByText(/close enough/)).toBeNull();
    expect(takeCaptureNote()).toMatch(/^path=still auto phone=android gate=ready held=2 cell=7\.5/);
  }, 12_000);

  it('still takes the photo on a tap when it cannot find the label', async () => {
    seen.there = false;
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} />);
    await screen.findByText('Point the camera at the SecureCode');
    await new Promise((resolve) => setTimeout(resolve, 600));
    fireEvent.click(screen.getByRole('button', { name: 'Take photo now' }));
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 4500 });
    expect(takeCaptureNote()).toMatch(/^path=still tap .*gate=searching/);
  });

  describe('and the torch', () => {
    const applyConstraints = vi.fn((_asked: { advanced: Array<{ torch?: boolean }> }) => Promise.resolve());
    const torchUsed = () => applyConstraints.mock.calls.some(([asked]) => asked.advanced.some((c) => c.torch === true));
    beforeEach(() => {
      applyConstraints.mockClear();
      const lit = { ...track, getCapabilities: () => ({ torch: true }), applyConstraints };
      getUserMedia.mockImplementationOnce(() => Promise.resolve({ getVideoTracks: () => [lit], getTracks: () => [lit] }));
    });
    const scan = async (retake?: Parameters<typeof LabelCapture>[0]['retake']) => {
      const onCapture = vi.fn();
      render(<LabelCapture onCapture={onCapture} onUnavailable={vi.fn()} retake={retake} />);
      await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 8000 });
    };

    it('is left alone in good light', async () => {
      await scan();
      expect(torchUsed()).toBe(false);
    });

    it('is tried on a dark label', async () => {
      seen.brightness = 60;
      await scan();
      expect(torchUsed()).toBe(true);
    }, 12_000);

    it('is never tried when the last photo came back for its colours: that advice says no torch', async () => {
      seen.brightness = 60;
      await scan({ advice: 'No torch.', reason: 'colours_unreadable' });
      expect(torchUsed()).toBe(false);
    }, 12_000);
  });

  // The owner's complaint of 28 Dec: a live scanner with the phone's camera offered on the same screen.
  it('never offers the phone camera or an upload next to the viewfinder', async () => {
    const { container } = render(<LabelPhoto onCapture={vi.fn()} />);
    await screen.findByText(/Focusing|Hold still/, undefined, { timeout: 3000 });
    expect(liveView()).toBeInTheDocument();
    expect(openCameraButton()).toBeNull();
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['Flashlight', 'Take photo now']);
  });

  it('shows what to change this time, and leaves time to read it before the photo', async () => {
    const onCapture = vi.fn();
    render(<LabelPhoto onCapture={onCapture} retake={{ advice: 'Move a little closer.', tryNo: 1, maxTries: 3 }} />);
    expect(screen.getByText('Photo 2 of 3')).toBeInTheDocument();
    expect(screen.getByText('Move a little closer.')).toBeInTheDocument();
    await screen.findByText(/Focusing|Hold still/, undefined, { timeout: 3000 });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(takePhoto).not.toHaveBeenCalled();
    await waitFor(() => expect(onCapture).toHaveBeenCalled(), { timeout: 4500 });
  }, 10_000);

  it('opens the camera again when the phone took it away while the page was hidden', async () => {
    render(<LabelCapture onCapture={vi.fn()} onUnavailable={vi.fn()} retake={{ advice: 'Again.' }} />);
    await screen.findByText(/Focusing|Hold still/, undefined, { timeout: 3000 });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    track.readyState = 'ended';
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2), { timeout: 2000 });
  });

  it('does not pull the shopper back when they leave while the photo is being taken', async () => {
    let finish: (photo: Blob) => void = () => undefined;
    takePhoto.mockImplementationOnce(() => new Promise<Blob>((resolve) => (finish = resolve)));
    const onCapture = vi.fn();
    const onUnavailable = vi.fn();
    const { unmount } = render(<LabelCapture onCapture={onCapture} onUnavailable={onUnavailable} />);
    await waitFor(() => expect(takePhoto).toHaveBeenCalled(), { timeout: 4500 });
    unmount();
    finish(new Blob(['still']));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(onCapture).not.toHaveBeenCalled();
    expect(onUnavailable).not.toHaveBeenCalled();
  });
});

describe('when the live scanner cannot work on this phone', () => {
  beforeEach(useCamera);

  it('becomes the phone camera screen when the camera is refused, and stays so', async () => {
    getUserMedia.mockImplementationOnce(() => Promise.reject(new DOMException('no', 'NotAllowedError')));
    render(<LabelPhoto onCapture={vi.fn()} />);
    expect(await screen.findByText(/camera is blocked for this page/)).toBeInTheDocument();
    expect(openCameraButton()).toBeEnabled();
    expect(liveView()).toBeNull();
    expect(captureMode()).toBe('camera');
  });

  it('becomes the phone camera screen when the camera gives no photo, and stops the video', async () => {
    takePhoto.mockImplementation(() => Promise.reject(new DOMException('no', 'UnknownError')));
    render(<LabelPhoto onCapture={vi.fn()} />);
    expect(await screen.findByText(/couldn't take the photo/, undefined, { timeout: 6000 })).toBeInTheDocument();
    expect(liveView()).toBeNull();
    expect(track.stop).toHaveBeenCalled();
  }, 10_000);

  it('tries the live scanner again next time when another app only held the camera', async () => {
    getUserMedia.mockImplementationOnce(() => Promise.reject(new DOMException('busy', 'NotReadableError')));
    render(<LabelPhoto onCapture={vi.fn()} />);
    expect(await screen.findByText(/couldn't start/)).toBeInTheDocument();
    expect(captureMode()).toBe('live');
  });
});

describe('an Android phone whose browser opens a lens that cannot focus', () => {
  const lens = (deviceId: string, capabilities: object) => {
    const own = { ...track, getCapabilities: () => capabilities, getSettings: () => ({ deviceId }), applyConstraints: () => Promise.resolve() };
    return { getVideoTracks: () => [own], getTracks: () => [own] };
  };
  const backLenses = [
    { kind: 'videoinput', deviceId: 'wide', label: 'camera2 2, facing back' },
    { kind: 'videoinput', deviceId: 'main', label: 'camera2 0, facing back' },
    { kind: 'videoinput', deviceId: 'selfie', label: 'camera2 1, facing front' },
  ];
  const useLenses = (main: object) => {
    const open = vi.fn((asked: { video: { deviceId?: { exact: string } } }) =>
      Promise.resolve(asked.video.deviceId?.exact === 'main' ? lens('main', main) : lens('wide', {})));
    const mediaDevices = { getUserMedia: open, enumerateDevices: () => Promise.resolve(backLenses) };
    vi.stubGlobal('navigator', { ...ANDROID, mediaDevices });
    useCamera();
    return open;
  };

  it("uses the phone's own camera when no lens can focus, and never sends a blurred photo", async () => {
    const open = useLenses({});
    const onCapture = vi.fn();
    render(<LabelPhoto onCapture={onCapture} />);
    expect(await screen.findByText(/can't focus on this phone/)).toBeInTheDocument();
    expect(openCameraButton()).toBeEnabled();
    expect(open.mock.calls.map(([asked]) => asked.video.deviceId?.exact)).toEqual([undefined, 'main', undefined]);
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('switches to the main lens when the phone has one', async () => {
    const open = useLenses({ focusMode: ['continuous'] });
    render(<LabelPhoto onCapture={vi.fn()} />);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    await screen.findByText(/Hold still|Focusing|Point the camera/);
    expect(open.mock.calls[1]?.[0].video.deviceId?.exact).toBe('main');
    expect(openCameraButton()).toBeNull();
  });
});

it('a browser that gives only video never opens a viewfinder', () => {
  vi.stubGlobal('ImageCapture', undefined);
  render(<LabelPhoto onCapture={vi.fn()} />);
  expect(liveView()).toBeNull();
  expect(openCameraButton()).toBeEnabled();
  expect(getUserMedia).not.toHaveBeenCalled();
});

describe('an iPhone', () => {
  const IPHONE = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) Version/27.2 Mobile/15E148 Safari/604.1', maxTouchPoints: 5 };
  const capabilities = { imageWidth: { min: 192, max: 4032 }, imageHeight: { min: 144, max: 3024 } };
  beforeEach(() => {
    vi.stubGlobal('navigator', { ...IPHONE, mediaDevices: { getUserMedia } });
    vi.stubGlobal('ImageCapture', class { takePhoto = takePhoto; getPhotoCapabilities = () => Promise.resolve(capabilities); });
  });

  it('scans live like an Android phone, asking for the photo by width and height', async () => {
    const onCapture = vi.fn();
    render(<LabelPhoto onCapture={onCapture} />);
    await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 4500 });
    expect(takePhoto).toHaveBeenCalledWith({ imageWidth: 4032, imageHeight: 3024 });
    expect(takeCaptureNote()).toMatch(/phone=ios/);
  });

  // 28 Dec and 2 Jan: the live scanner opened on the owner's iPhone, its photo never came, and the page went over
  // to the phone's camera. The owner wants the live scanner and nothing else there.
  describe('that gives no photo sends the live picture of the same moment', () => {
    const sendsTheLivePicture = async (note: RegExp) => {
      vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob(['live'], { type: 'image/jpeg' })));
      const onCapture = vi.fn();
      render(<LabelPhoto onCapture={onCapture} />);
      await waitFor(() => expect(onCapture).toHaveBeenCalledOnce(), { timeout: 9000 });
      expect(await (onCapture.mock.calls[0]?.[0] as Blob).text()).toBe('live');
      expect(takeCaptureNote()).toMatch(note);
      expect(openCameraButton()).toBeNull();
      expect(captureMode()).toBe('live');
    };
    beforeEach(() => {
      vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(3024);
      vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(4032);
      // A cell in the larger video has more px: 7.5 of a 1920 px wide one.
      seen.cellPx = 7.5 * (4032 / 1920);
    });

    it('because it refuses', async () => {
      takePhoto.mockImplementation(() => Promise.reject(new DOMException('no', 'UnknownError')));
      await sendsTheLivePicture(/^path=frame still=none\(UnknownError\) auto phone=ios gate=ready video=3024x4032 cell=7\.5/);
    }, 12_000);

    it('because nothing comes back', async () => {
      takePhoto.mockImplementation(() => new Promise<Blob>(() => undefined));
      await sendsTheLivePicture(/^path=frame still=none\(timeout\)/);
    }, 12_000);

    it('because the photo is a small one', async () => {
      takePhoto.mockImplementation(() => Promise.resolve(new Blob(['still'])));
      vi.stubGlobal('createImageBitmap', () => Promise.resolve({ width: 1920, height: 1080, close: () => undefined }));
      await sendsTheLivePicture(/^path=frame still=none\(small\)/);
    }, 12_000);

    it('because its Safari is older than iOS 18.4', async () => {
      vi.stubGlobal('ImageCapture', undefined);
      await sendsTheLivePicture(/^path=frame still=none\(not_offered\)/);
      expect(takePhoto).not.toHaveBeenCalled();
    }, 12_000);
  });

  it('says how to allow the camera when it is blocked, and never opens its own', async () => {
    vi.stubGlobal('navigator', { ...IPHONE, mediaDevices: { getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')) } });
    render(<LabelPhoto onCapture={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: 'The camera is blocked for this page' })).toBeInTheDocument();
    expect(screen.getByText(/Website Settings/)).toBeInTheDocument();
    expect(openCameraButton()).toBeNull();
  });

  it('starts the scanner again when another app had the camera', async () => {
    getUserMedia.mockImplementationOnce(() => Promise.reject(new DOMException('busy', 'NotReadableError')));
    render(<LabelPhoto onCapture={vi.fn()} />);
    expect(await screen.findByRole('heading', { name: "The camera didn't start" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(liveView()).toBeInTheDocument();
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
  });
});
