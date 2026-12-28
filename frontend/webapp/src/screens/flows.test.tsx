import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderApp } from '../test/renderApp';

describe('verify flows', () => {
  it('manual code → registered result; Back skips the spinner; the scan is in history', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/scan/manual');

    await user.type(screen.getByLabelText('Verification code'), 'ts-4xk9-2210-qw');
    await user.click(screen.getByRole('button', { name: 'Verify code' }));

    expect(await screen.findByRole('heading', { level: 1, name: 'Registered' })).toBeInTheDocument();
    expect(screen.getByText('First check of this code')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/result/TS-4XK9-2210-QW');

    await act(async () => {
      await router.navigate(-1);
    });
    expect(router.state.location.pathname).toBe('/scan/manual');

    await act(async () => {
      await router.navigate('/history');
    });
    expect(await screen.findByRole('button', { name: /Aurora Vitamin C Serum.*Registered/ })).toBeInTheDocument();
  });

  it('suspicious code → alert with reasons → report carries the code → reference number', async () => {
    const user = userEvent.setup();
    const { router } = renderApp('/verify/TS-7QH2-8841-ZP');

    expect(await screen.findByRole('heading', { level: 1, name: 'Could not verify' })).toBeInTheDocument();
    expect(screen.getByText('142 times')).toBeInTheDocument();
    expect(screen.getByText('Code already used')).toBeInTheDocument();
    expect(screen.getByText('This code is registered to')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Report this product' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Report a product' })).toBeInTheDocument();
    expect(router.state.location.search).toBe('?code=TS-7QH2-8841-ZP');
    expect(screen.getByText('TS-7QH2-8841-ZP')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Looks copied' }));
    await user.click(screen.getByRole('button', { name: 'Submit report' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Report sent' })).toBeInTheDocument();
    expect(screen.getByText(/TS-RP-88213/)).toBeInTheDocument();
  });

  it('not_found shows the alert without a product card', async () => {
    renderApp('/verify/TS-0000-0000-00');
    expect(await screen.findByRole('heading', { level: 1, name: 'Could not verify' })).toBeInTheDocument();
    // The landing mark repeats the reason while it plays, but it is aria-hidden, so look on the screen itself.
    const page = within(document.querySelector('.night') as HTMLElement);
    expect(page.getByText("This code isn't in the brand's registry")).toBeInTheDocument();
    expect(screen.queryByText('This code is registered to')).toBeNull();
  });

  it('a failed request offers retry instead of a verdict', async () => {
    const { router } = renderApp('/verify/TS-ERR0-0000-00');
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByRole('heading', { name: "Couldn't verify right now" })).toBeInTheDocument();
    expect(within(alert).getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/verify/TS-ERR0-0000-00');
  });

  it('shows the empty history state', async () => {
    renderApp('/history');
    expect(await screen.findByText('No scans yet — verify your first product.')).toBeInTheDocument();
  });

  it('registers a warranty', async () => {
    const user = userEvent.setup();
    renderApp('/product/aurora-vitamin-c-serum/warranty');

    await user.type(await screen.findByLabelText('Full name'), 'Asha Rao');
    await user.type(screen.getByLabelText('Email'), 'asha@example.com');
    fireEvent.change(screen.getByLabelText('Purchase date'), { target: { value: '2025-01-15' } });
    await user.click(screen.getByRole('button', { name: 'Activate warranty' }));

    expect(await screen.findByRole('heading', { name: 'Warranty activated' })).toBeInTheDocument();
  });
});

describe('camera permission denied', () => {
  const original = {
    isSecureContext: Object.getOwnPropertyDescriptor(window, 'isSecureContext'),
    mediaDevices: Object.getOwnPropertyDescriptor(navigator, 'mediaDevices'),
  };

  afterEach(() => {
    if (original.isSecureContext) Object.defineProperty(window, 'isSecureContext', original.isSecureContext);
    else Reflect.deleteProperty(window, 'isSecureContext');
    if (original.mediaDevices) Object.defineProperty(navigator, 'mediaDevices', original.mediaDevices);
    else Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  it('explains the block and routes to manual entry', async () => {
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Permission denied', 'NotAllowedError')) },
    });
    const user = userEvent.setup();
    const { router } = renderApp('/scan');

    // The scanner takes about a second to give up on the camera, right at the default 1 s wait:
    // the test passed or failed with the machine's load. The test's own limit must be longer than
    // the wait inside it, or the two run out together (28 Dec: timed out at 5 s under load).
    const alert = await screen.findByRole('alert', undefined, { timeout: 10_000 });
    expect(within(alert).getByText('Camera access is blocked')).toBeInTheDocument();
    await user.click(within(alert).getByRole('button', { name: 'Enter code manually' }));
    expect(router.state.location.pathname).toBe('/scan/manual');
  }, 20_000);
});

describe('the code on your pack', () => {
  it('product details name the exact unit that was scanned', async () => {
    const user = userEvent.setup();
    renderApp('/scan/manual');

    await user.type(screen.getByLabelText('Verification code'), 'ts-4xk9-2210-qw');
    await user.click(screen.getByRole('button', { name: 'Verify code' }));
    await screen.findByRole('heading', { level: 1, name: 'Registered' });
    await user.click(screen.getByRole('button', { name: 'Full details' }));

    expect(await screen.findByText('Code on your pack')).toBeInTheDocument();
    expect(screen.getByText('TS-4XK9-2210-QW')).toBeInTheDocument();
  });

  it('leaves it out when the product is opened without a scan', async () => {
    renderApp('/product/aurora-vitamin-c-serum');
    await screen.findByRole('heading', { name: 'Specifications' });
    expect(screen.queryByText('Code on your pack')).toBeNull();
  });
});
