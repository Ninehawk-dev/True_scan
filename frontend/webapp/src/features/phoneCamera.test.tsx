import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { takeCaptureNote } from '../lib/captureNote';
import * as labelCrop from '../lib/labelCrop';
import { usesPhoneCamera } from '../lib/phoneCamera';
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
});

describe("the phone's own camera on an iPhone", () => {
  it('is used on iPhones and iPads only', () => {
    onPhone(IPHONE);
    expect(usesPhoneCamera()).toBe(true);
    onPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5);
    expect(usesPhoneCamera()).toBe(true);
    onPhone('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0);
    expect(usesPhoneCamera()).toBe(false);
    onPhone(ANDROID);
    expect(usesPhoneCamera()).toBe(false);
  });

  it('opens on the tap and sends the photo, noted as the camera app', async () => {
    onPhone(IPHONE);
    const onCapture = vi.fn();
    render(<PhoneCamera onCapture={onCapture} />);
    await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
    expect(opened).toHaveBeenCalledOnce();
    takePhoto();
    await waitFor(() => expect(onCapture).toHaveBeenCalledWith(photo));
    expect(takeCaptureNote()).toBe('path=app');
  });

  it('says what to change when the photo cannot be used, and lets it be taken again', async () => {
    onPhone(IPHONE);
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

  it('opens the iPhone camera with one tap and never starts a live scanner', async () => {
    onPhone(IPHONE);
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

  it('leaves Android on the live scanner', async () => {
    onPhone(ANDROID);
    const { router } = renderApp('/', service());
    await userEvent.click(await screen.findByRole('button', { name: /Verify a product/ }));
    expect(opened).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe('/scan');
  });
});

it('keeps a photo taken before the scan page was ready, and uses it once', async () => {
  onPhone(IPHONE);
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
