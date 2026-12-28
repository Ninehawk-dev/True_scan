import { useCallback, useEffect, useReducer, useRef } from 'react';
import { PHOTO_CODE } from '../lib/captureStore';
import { normalizeCode } from '../lib/code';
import { notePhotoChecked, noteRetake, RetakeError } from '../lib/retakes';
import type { LocationReading, VerificationResult, VerifyState } from '../lib/types';
import { useVerificationService } from './useVerificationService';

export type VerifyEvent =
  | { type: 'SUBMIT'; code: string }
  | { type: 'RESOLVED'; result: VerificationResult }
  | { type: 'FAILED'; message: string; retake?: boolean }
  | { type: 'RESET' };

export const initialVerifyState: VerifyState = { status: 'idle' };

/**
 * The verify flow as an explicit state machine (spec §4):
 * idle → verifying → done | error, with error → verifying on retry.
 * Events that don't apply to the current state are ignored. A photo
 * verification (code PHOTO_CODE) accepts whichever label the engine matched.
 */
export function verifyReducer(state: VerifyState, event: VerifyEvent): VerifyState {
  switch (event.type) {
    case 'SUBMIT':
      return state.status === 'verifying' && state.code === event.code
        ? state
        : { status: 'verifying', code: event.code };
    case 'RESOLVED':
      return state.status === 'verifying' && (state.code === PHOTO_CODE || state.code === event.result.code)
        ? { status: 'done', result: event.result }
        : state;
    case 'FAILED':
      if (state.status !== 'verifying') return state;
      // `retake`: the server looked at the photo and asked for another. Sending the same one again
      // can't help, and it once counted as "the doubt repeated" and made an original a suspected copy.
      return event.retake
        ? { status: 'error', message: event.message, code: state.code, retake: true }
        : { status: 'error', message: event.message, code: state.code };
    case 'RESET':
      return initialVerifyState;
  }
}

export function useVerification() {
  const service = useVerificationService();
  const [state, dispatch] = useReducer(verifyReducer, initialVerifyState);
  const latestRequest = useRef(0);
  const mounted = useRef(false);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (code: string, call: () => Promise<VerificationResult>) => {
    const request = ++latestRequest.current;
    dispatch({ type: 'SUBMIT', code });
    const current = () => mounted.current && request === latestRequest.current;
    try {
      const result = await call();
      if (current()) dispatch({ type: 'RESOLVED', result });
    } catch (error) {
      if (current()) {
        dispatch({
          type: 'FAILED',
          message: error instanceof Error ? error.message : 'Verification failed.',
          retake: error instanceof RetakeError,
        });
      }
    }
  }, []);

  const verify = useCallback(
    (rawCode: string) => {
      const code = normalizeCode(rawCode);
      return run(code, () => service.verifyCode(code));
    },
    [run, service],
  );

  const verifyPhoto = useCallback(
    (photo: Blob, location?: LocationReading) =>
      run(PHOTO_CODE, async () => {
        // Retakes in a row are counted, so the scanner can offer the phone's own camera app.
        try {
          const result = await service.verifyImage(photo, location);
          notePhotoChecked();
          return result;
        } catch (error) {
          if (error instanceof RetakeError) noteRetake();
          throw error;
        }
      }),
    [run, service],
  );

  const reset = useCallback(() => dispatch({ type: 'RESET' }), []);

  return { state, verify, verifyPhoto, reset };
}
