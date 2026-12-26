import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeCaptureNote } from '../lib/captureNote';
import { LabelCapture } from './LabelCapture';

// A colour label, whole and close enough, is in every video frame.
vi.mock('../lib/colourGuide', async (original) => ({
  ...(await original<typeof import('../lib/colourGuide')>()),
  assessColourGrids: () => ({ kind: 'ok' }),
  locateColourLabel: () => ({ guide: { kind: 'none' }, box: null, cellPx: 0 }),
}));
vi.mock('../lib/codeReader', () => ({ createCodeReader: () => ({ ready: Promise.resolve(), find: () => Promise.resolve([]) }) }));

const track = { readyState: 'live', muted: false, stop: vi.fn() };
const getUserMedia = vi.fn(() => Promise.resolve({ getVideoTracks: () => [track], getTracks: () => [track] }));
const takePhoto = vi.fn(() => Promise.resolve(new Blob(['still'], { type: 'image/jpeg' })));

/** A bright, sharp, steady frame: a fine checkerboard. */
function frameData(width: number, height: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.fill((i + Math.floor(i / width)) % 2 ? 180 : 100, i * 4, i * 4 + 4);
  return { data, width, height };
}

beforeEach(() => {
  track.readyState = 'live';
  track.muted = false;
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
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
  takePhoto.mockClear();
  takeCaptureNote();
});

const cameraInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[capture="environment"]')!;

describe('a browser that gives only video (iPhone)', () => {
  beforeEach(() => vi.stubGlobal('ImageCapture', undefined));

  it('never sends a video frame of a colour label; the shutter opens the phone camera instead', async () => {
    const onCapture = vi.fn();
    const { container } = render(<LabelCapture onCapture={onCapture} />);
    expect(screen.getByRole('button', { name: 'Take the photo' })).toBeInTheDocument();
    await screen.findByText(/SecureCode found/, undefined, { timeout: 3000 });
    // Longer than the still path below needs to take its photo.
    await new Promise((resolve) => setTimeout(resolve, 2500));
    expect(onCapture).not.toHaveBeenCalled();

    const opened = vi.spyOn(cameraInput(container), 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Take photo now' }));
    expect(opened).toHaveBeenCalledOnce();
    expect(onCapture).not.toHaveBeenCalled();
  });

  it("sends the photo from the phone's camera, noted as such", async () => {
    const onCapture = vi.fn();
    const { container } = render(<LabelCapture onCapture={onCapture} />);
    const photo = new File(['jpeg'], 'IMG_1.jpg', { type: 'image/jpeg' });
    fireEvent.change(cameraInput(container), { target: { files: [photo] } });
    await waitFor(() => expect(onCapture).toHaveBeenCalledWith(photo));
    expect(takeCaptureNote()).toBe('path=app');
  });

  it('starts the video again when the phone camera is closed and left it frozen', async () => {
    const { container } = render(<LabelCapture onCapture={vi.fn()} />);
    await screen.findByText(/SecureCode found/, undefined, { timeout: 3000 });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    track.muted = true;
    fireEvent(cameraInput(container), new Event('cancel'));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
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
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices }));
    vi.stubGlobal('ImageCapture', class { takePhoto = takePhoto; });
    return open;
  };

  it("asks for a photo from the phone's camera when no lens can focus, and never sends a blurred one", async () => {
    const open = useLenses({});
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} />);
    expect(await screen.findByRole('button', { name: 'Take the photo' })).toBeInTheDocument();
    expect(open.mock.calls.map(([asked]) => asked.video.deviceId?.exact)).toEqual([undefined, 'main', undefined]);
    await screen.findByText(/SecureCode found/, undefined, { timeout: 3000 });
    expect(onCapture).not.toHaveBeenCalled();
  });

  it('switches to the main lens when the phone has one', async () => {
    const open = useLenses({ focusMode: ['continuous'] });
    render(<LabelCapture onCapture={vi.fn()} />);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
    await screen.findByText(/Hold steady|Point the camera/);
    expect(open.mock.calls[1]?.[0].video.deviceId?.exact).toBe('main');
    expect(screen.queryByRole('button', { name: 'Take the photo' })).toBeNull();
  });
});

describe('a browser that takes photos (Android)', () => {
  it('still photographs a colour label by itself', async () => {
    vi.stubGlobal('ImageCapture', class { takePhoto = takePhoto; });
    const onCapture = vi.fn();
    render(<LabelCapture onCapture={onCapture} />);
    expect(screen.queryByRole('button', { name: 'Take the photo' })).toBeNull();
    await waitFor(() => expect(onCapture).toHaveBeenCalled(), { timeout: 4500 });
    expect(takePhoto).toHaveBeenCalled();
  });
});
