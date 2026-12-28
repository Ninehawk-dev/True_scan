import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { endScan, lastRetake, retakesSoFar, RetakeError } from '../lib/retakes';
import type { VerificationResult, VerifyState } from '../lib/types';
import { VerificationServiceProvider } from '../services/VerificationServiceProvider';
import { createMockVerificationService } from '../services/verificationService';
import { memoryHistory } from '../test/memoryHistory';
import { initialVerifyState, useVerification, verifyReducer } from './useVerification';

const resultFor = (code: string): VerificationResult => ({
  code,
  verdict: 'not_found',
  state: 'not_registered',
  firstScan: false,
  scanCount: 0,
  flags: [],
});

describe('verifyReducer', () => {
  const verifying: VerifyState = { status: 'verifying', code: 'TS-A' };

  it('idle → verifying on SUBMIT', () => {
    expect(verifyReducer(initialVerifyState, { type: 'SUBMIT', code: 'TS-A' })).toEqual(verifying);
  });

  it('verifying → done when the result is for the code being verified', () => {
    const result = resultFor('TS-A');
    expect(verifyReducer(verifying, { type: 'RESOLVED', result })).toEqual({ status: 'done', result });
  });

  it('ignores a result for a different code', () => {
    expect(verifyReducer(verifying, { type: 'RESOLVED', result: resultFor('TS-B') })).toBe(verifying);
  });

  it('verifying → error on FAILED, keeping the code for retry', () => {
    expect(verifyReducer(verifying, { type: 'FAILED', message: 'offline' })).toEqual({
      status: 'error',
      message: 'offline',
      code: 'TS-A',
    });
  });

  it('ignores RESOLVED and FAILED outside verifying', () => {
    expect(verifyReducer(initialVerifyState, { type: 'RESOLVED', result: resultFor('TS-A') })).toBe(initialVerifyState);
    expect(verifyReducer(initialVerifyState, { type: 'FAILED', message: 'x' })).toBe(initialVerifyState);
  });

  it('error → verifying on retry', () => {
    const error: VerifyState = { status: 'error', message: 'offline', code: 'TS-A' };
    expect(verifyReducer(error, { type: 'SUBMIT', code: 'TS-A' })).toEqual(verifying);
  });

  it('keeps the same state for a duplicate SUBMIT and restarts for a new code', () => {
    expect(verifyReducer(verifying, { type: 'SUBMIT', code: 'TS-A' })).toBe(verifying);
    expect(verifyReducer(verifying, { type: 'SUBMIT', code: 'TS-B' })).toEqual({ status: 'verifying', code: 'TS-B' });
  });

  it('accepts whichever label a photo verification matched', () => {
    const photo: VerifyState = { status: 'verifying', code: 'photo' };
    const result = resultFor('SN-4');
    expect(verifyReducer(photo, { type: 'RESOLVED', result })).toEqual({ status: 'done', result });
  });

  it('RESET returns to idle from any state', () => {
    expect(verifyReducer({ status: 'done', result: resultFor('TS-A') }, { type: 'RESET' })).toEqual(initialVerifyState);
  });
});

describe('useVerification', () => {
  function setup() {
    const service = createMockVerificationService({ delayMs: 0, history: memoryHistory() });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <VerificationServiceProvider service={service}>{children}</VerificationServiceProvider>
    );
    return renderHook(() => useVerification(), { wrapper });
  }

  it.each([
    ['TS-4XK9-2210-QW', 'registered'],
    ['TS-7QH2-8841-ZP', 'suspicious'],
    ['TS-0000-0000-00', 'not_found'],
  ])('%s → done with verdict %s', async (code, verdict) => {
    const { result } = setup();
    act(() => {
      void result.current.verify(code);
    });
    expect(result.current.state).toEqual({ status: 'verifying', code });
    await waitFor(() => expect(result.current.state.status).toBe('done'));
    const state = result.current.state;
    expect(state.status === 'done' && state.result.verdict).toBe(verdict);
  });

  it('normalises the code before verifying', async () => {
    const { result } = setup();
    act(() => {
      void result.current.verify('  ts-4xk9-2210-qw ');
    });
    expect(result.current.state).toEqual({ status: 'verifying', code: 'TS-4XK9-2210-QW' });
    await waitFor(() => expect(result.current.state.status).toBe('done'));
  });

  it('verifies a photo', async () => {
    const { result } = setup();
    act(() => {
      void result.current.verifyPhoto(new Blob(['jpeg']));
    });
    expect(result.current.state).toEqual({ status: 'verifying', code: 'photo' });
    await waitFor(() => expect(result.current.state.status).toBe('done'));
  });

  it('counts retakes in a row, and a photo the engine could judge starts the count again', async () => {
    const base = createMockVerificationService({ delayMs: 0, history: memoryHistory() });
    let retake = true;
    const service = {
      ...base,
      verifyImage: (photo: Blob) => (retake ? Promise.reject(new RetakeError('again')) : base.verifyImage(photo)),
    };
    const wrapper = ({ children }: { children: ReactNode }) => (
      <VerificationServiceProvider service={service}>{children}</VerificationServiceProvider>
    );
    const { result } = renderHook(() => useVerification(), { wrapper });
    endScan();
    for (const expected of [1, 2]) {
      await act(() => result.current.verifyPhoto(new Blob(['jpeg'])));
      expect(result.current.state.status).toBe('error');
      expect(retakesSoFar()).toBe(expected);
    }
    expect(lastRetake()?.advice).toBe('again');
    retake = false;
    await act(() => result.current.verifyPhoto(new Blob(['jpeg'])));
    expect(result.current.state.status).toBe('done');
    expect(retakesSoFar()).toBe(0);
    expect(lastRetake()).toBeNull();
  });

  it('moves to error when the service fails', async () => {
    const { result } = setup();
    act(() => {
      void result.current.verify('TS-ERR0-0000-00');
    });
    await waitFor(() => expect(result.current.state.status).toBe('error'));
    expect(result.current.state).toMatchObject({ status: 'error', code: 'TS-ERR0-0000-00' });
  });
});
