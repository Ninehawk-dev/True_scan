import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLocationConsent } from '../hooks/useLocationConsent';
import { forgetLocationAnswer, locationForScan, locationSettled } from '../lib/location';
import { LocationConsent } from './LocationConsent';

const originalGeolocation = Object.getOwnPropertyDescriptor(navigator, 'geolocation');
const originalPermissions = Object.getOwnPropertyDescriptor(navigator, 'permissions');

function stub(permission: PermissionState, answers: ('success' | 'denied' | 'timeout')[]) {
  let prompts = 0;
  Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: () => Promise.resolve({ state: permission }) } });
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (ok: PositionCallback, fail: PositionErrorCallback) => {
        const answer = answers[Math.min(prompts, answers.length - 1)];
        prompts++;
        if (answer === 'success') ok({ coords: { latitude: 22.7, longitude: 75.8, accuracy: 9 } } as GeolocationPosition);
        else fail({ code: answer === 'denied' ? 1 : 3 } as GeolocationPositionError);
      },
    },
  });
  return () => prompts;
}

afterEach(() => {
  forgetLocationAnswer('shared');
  forgetLocationAnswer('skipped');
  for (const [name, descriptor] of [['geolocation', originalGeolocation], ['permissions', originalPermissions]] as const) {
    if (descriptor) Object.defineProperty(navigator, name, descriptor);
    else Reflect.deleteProperty(navigator, name);
  }
});

function Scan() {
  const consent = useLocationConsent();
  if (consent.state === 'ready') return <p>{consent.skipped ? 'scanning without location' : 'scanning with location'}</p>;
  if (consent.state === 'checking') return <p>checking</p>;
  return (
    <LocationConsent state={consent.state} failure={consent.failure} onAllow={() => void consent.allow()} onRetry={() => void consent.retry()} onSkip={consent.skip} />
  );
}

describe('the location question on the scan screen', () => {
  it('explains first, and goes on to scan once the shopper allows', async () => {
    const prompts = stub('prompt', ['success']);
    render(<Scan />);
    expect(await screen.findByRole('heading', { name: 'Share your location?' })).toBeInTheDocument();
    expect(screen.getByText('12 months, then removed')).toBeInTheDocument();
    expect(prompts()).toBe(0);
    await userEvent.click(screen.getByRole('button', { name: 'Allow location' }));
    expect(await screen.findByText('scanning with location')).toBeInTheDocument();
  });

  it('shows how to fix a refusal, asks again on retry, and only then offers to go on without location', async () => {
    const prompts = stub('prompt', ['denied', 'denied']);
    render(<Scan />);
    await userEvent.click(await screen.findByRole('button', { name: 'Allow location' }));

    expect(await screen.findByRole('heading', { name: 'Location is off for this page' })).toBeInTheDocument();
    expect(screen.getByText('You can check your product without it.')).toBeInTheDocument();
    // The steps of the device in hand only: this test browser is a computer.
    expect(screen.getByText(/Click the small icon next to the address/)).toBeInTheDocument();
    expect(screen.queryByText(/Privacy & Security/)).toBeNull();
    // Asking again shows nothing once the browser was told no, so going on comes first.
    expect(screen.getAllByRole('button').map((button) => button.textContent)).toEqual(['Continue without location', 'Try again']);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { name: 'Location is off for this page' })).toBeInTheDocument();
    expect(prompts()).toBe(2);

    await userEvent.click(screen.getByRole('button', { name: 'Continue without location' }));
    expect(await screen.findByText('scanning without location')).toBeInTheDocument();
  });

  it('goes straight to the help screen when the browser has already blocked location', async () => {
    const prompts = stub('denied', ['denied']);
    render(<Scan />);
    expect(await screen.findByRole('heading', { name: 'Location is off for this page' })).toBeInTheDocument();
    expect(prompts()).toBe(0);
  });

  it('does not ask at all when the browser has location allowed', async () => {
    stub('granted', ['success']);
    render(<Scan />);
    expect(await screen.findByText('scanning with location')).toBeInTheDocument();
  });

  it('does not ask twice in one scan, whatever the answer was', async () => {
    const shared = stub('prompt', ['success']);
    const first = render(<Scan />);
    await userEvent.click(await screen.findByRole('button', { name: 'Allow location' }));
    await screen.findByText('scanning with location');
    first.unmount();
    render(<Scan />);
    expect(await screen.findByText('scanning with location')).toBeInTheDocument();
    expect(locationSettled()).toBe(true);
    expect(shared()).toBe(2); // a fresh position, with nothing on the screen
  });

  it('keeps "without location" for every photo of the scan, and asks again on the next one', async () => {
    const prompts = stub('denied', ['denied']);
    const first = render(<Scan />);
    await userEvent.click(await screen.findByRole('button', { name: 'Continue without location' }));
    await expect(locationForScan()).resolves.toEqual({ status: 'declined' });
    first.unmount();
    const second = render(<Scan />);
    expect(await screen.findByText('scanning without location')).toBeInTheDocument();
    expect(prompts()).toBe(0);
    second.unmount();
    forgetLocationAnswer('skipped'); // the scan has its answer
    render(<Scan />);
    expect(await screen.findByRole('heading', { name: 'Location is off for this page' })).toBeInTheDocument();
  });

  it('lets the shopper go on while the question is open, and a later answer does not bring the page back', async () => {
    let allow: PositionCallback = () => undefined;
    stub('prompt', ['success']);
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: (ok: PositionCallback) => { allow = ok; } },
    });
    render(<Scan />);
    await userEvent.click(await screen.findByRole('button', { name: 'Allow location' }));
    await userEvent.click(screen.getByRole('button', { name: 'Continue without location' }));
    expect(await screen.findByText('scanning without location')).toBeInTheDocument();

    await act(async () => allow({ coords: { latitude: 22.7, longitude: 75.8, accuracy: 9 } } as GeolocationPosition));
    expect(screen.getByText('scanning without location')).toBeInTheDocument();
    await expect(locationForScan()).resolves.toEqual({ status: 'declined' });
  });

  it('shows iPhone steps on an iPhone, and only those', async () => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)');
    stub('denied', ['denied']);
    render(<Scan />);
    expect(await screen.findByText(/In Safari, tap/)).toBeInTheDocument();
    expect(screen.queryByText(/next to the address at the top/)).toBeNull();
    agent.mockRestore();
  });

  it('says a slow phone was slow, not that the shopper refused', async () => {
    stub('prompt', ['timeout']);
    render(<Scan />);
    await userEvent.click(await screen.findByRole('button', { name: 'Allow location' }));
    expect(await screen.findByRole('heading', { name: "We couldn't find your location" })).toBeInTheDocument();
    expect(screen.getByText(/took too long/)).toBeInTheDocument();
  });
});
