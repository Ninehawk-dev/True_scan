import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeCaptureNote } from '../lib/captureNote';
import * as labelCrop from '../lib/labelCrop';
import { isIPhone, onPhonePhoto } from '../lib/phoneCamera';
import { createEngineVerificationService } from '../services/engineVerificationService';
import { memoryHistory } from '../test/memoryHistory';
import { renderApp } from '../test/renderApp';
import { PhoneCamera } from './PhoneCamera';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/27.2 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36';
const getUserMedia = vi.fn(() => new Promise<MediaStream>(() => undefined));

function onPhone(userAgent: string, maxTouchPoints = 5) {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { mediaDevices: { getUserMedia } }));
  Object.defineProperty(navigator, 'userAgent', { value: userAgent });
  Object.defineProperty(navigator, 'maxTouchPoints', { value: maxTouchPoints });
}

const cameraInput = () => document.querySelector<HTMLInputElement>('body > input[capture="environment"]')!;
const photo = new File(['jpeg'], 'IMG_1.jpg', { type: 'image/jpeg' });
const takePhoto = () => fireEvent.change(cameraInput(), { target: { files: [photo] } });

let opened: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  opened = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  getUserMedia.mockClear();
  takeCaptureNote();
  // A photo no test picked up must not reach the next one.
  onPhonePhoto(() => undefined)();
  sessionStorage.clear();
});

describe("the phone's own camera", () => {
  it('knows iPhones and iPads from Macs and Android phones', () => {
    onPhone(IPHONE);
    expect(isIPhone()).toBe(true);
    onPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5);
    expect(isIPhone()).toBe(true);
    onPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0);
    expect(isIPhone()).toBe(false);
    onPhone(ANDROID);
    expect(isIPhone()).toBe(false);
  });

  it('opens on the tap and sends the photo, noted as the camera app', async () => {
    onPhone(ANDROID);
    const onCapture = vi.fn();
    render(<PhoneCamera onCapture={onCapture} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
    expect(opened).toHaveBeenCalledOnce();
    takePhoto();
    await waitFor(() => expect(onCapture).toHaveBeenCalledWith(photo));
    expect(takeCaptureNote()).toBe('path=app');
  });

  it('says what to change when the photo cannot be used, and lets it be taken again', async () => {
    onPhone(ANDROID);
    vi.spyOn(labelCrop, 'prepareLabelPhoto').mockResolvedValue({ kind: 'retake', hint: 'Glare on the label' });
    const onCapture = vi.fn();
    render(<PhoneCamera onCapture={onCapture} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
    takePhoto();
    expect(await screen.findByText('Glare on the label')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take it again' })).toBeEnabled();
    expect(onCapture).not.toHaveBeenCalled();
  });
});

describe('starting a scan from the home page', () => {
  const service = () =>
    createEngineVerificationService({ baseUrl: 'https://engine.test', history: memoryHistory(), fetchImpl: vi.fn(() => new Promise<Response>(() => undefined)) });

  it('opens the camera of an Android phone that only gives video with one tap, and never starts a live scanner', async () => {
    onPhone(ANDROID);
    vi.stubGlobal('ImageCapture', undefined);
    const { router } = renderApp('/', service());
    await userEvent.click(await screen.findByRole('button', { name: /Verify a product/ }));
    expect(opened).toHaveBeenCalledOnce();
    expect(router.state.location.pathname).toBe('/scan');
    // The photo comes back while the scan page may still be asking for the location: it is kept.
    takePhoto();
    const skip = screen.queryByRole('button', { name: /Continue without location/ });
    if (skip) await userEvent.click(skip);
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it.each([
    ['Android', ANDROID, class {}],
    ['an iPhone', IPHONE, class {}],
    ['an older iPhone', IPHONE, undefined],
  ])('starts the live scanner on %s', async (_phone, userAgent, grabber) => {
    onPhone(userAgent);
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('ImageCapture', grabber);
    const { router } = renderApp('/', service());
    await userEvent.click(await screen.findByRole('button', { name: /Verify a product/ }));
    expect(opened).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/scan');
  });
});

describe('what its screen says', () => {
  it('shows what to change in place of the general tips', () => {
    onPhone(ANDROID);
    render(<PhoneCamera onCapture={vi.fn()} retake={{ advice: 'There is glare on the label.', tryNo: 2, maxTries: 3 }} />);
    expect(screen.getByText('Photo 3 of 3')).toBeInTheDocument();
    expect(screen.getByText('There is glare on the label.')).toBeInTheDocument();
    expect(screen.queryByText(/Tap it on the screen to focus/)).toBeNull();
  });

  it('asks again for a photo lost because the phone closed the page behind the camera', async () => {
    onPhone(ANDROID);
    sessionStorage.setItem('scanner.cameraOpen', String(Date.now()));
    vi.resetModules(); // a page just loaded: it has opened no camera itself
    const { PhoneCamera: Reloaded } = await import('./PhoneCamera');
    render(<Reloaded onCapture={vi.fn()} />);
    expect(screen.getByText(/didn't reach this page/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Take it again' })).toBeEnabled();
  });

  it('says nothing about a lost photo once the camera was closed the normal way', async () => {
    onPhone(ANDROID);
    vi.resetModules();
    const { openPhoneCamera } = await import('../lib/phoneCamera');
    openPhoneCamera();
    expect(sessionStorage.getItem('scanner.cameraOpen')).not.toBeNull();
    const inputs = document.querySelectorAll<HTMLInputElement>('body > input[capture="environment"]');
    fireEvent(inputs[inputs.length - 1]!, new Event('cancel'));
    expect(sessionStorage.getItem('scanner.cameraOpen')).toBeNull();
  });
});

it('keeps a photo taken before the scan page was ready, and uses it once', async () => {
  onPhone(ANDROID);
  const { openPhoneCamera } = await import('../lib/phoneCamera');
  openPhoneCamera();
  takePhoto();
  const onCapture = vi.fn();
  const first = render(<PhoneCamera onCapture={onCapture} />);
  await waitFor(() => expect(onCapture).toHaveBeenCalledWith(photo));
  first.unmount();
  const again = vi.fn();
  render(<PhoneCamera onCapture={again} />);
  expect(screen.getByRole('button', { name: 'Open the camera' })).toBeEnabled();
  expect(again).not.toHaveBeenCalled();
});
