// The shopper's scanner, with the calibration judging the pattern score instead of the engine's line. The signs
// of a copy are checked as on a live scan.
// Everything else — product details, offers, journey, reports — goes through the ordinary engine
// service, so the flow a demo shows is the real one. Scans made this way are not recorded by the
// engine and never join the calibration data.
import { noteCapture, takeCaptureNote } from '../lib/captureNote';
import { RetakeError, scanSessionId } from '../lib/retakes';
import { createStore } from '../lib/storage';
import type { ScanRecord } from '../lib/types';
import { createEngineVerificationService, toVerificationResult, VERIFY_TIMEOUT_MS } from './engineVerificationService';
import { storedPasscode } from './calibrationService';
import { preparePhoto } from '../lib/preparePhoto';
import type { VerificationService } from './verificationService';

const SERVICE_MESSAGE = "Couldn't reach the verification service. Try again in a moment.";
const UNREADABLE_MESSAGE = "Couldn't find the SecureCode in that photo. Move closer and hold steady.";

export function createCalibratedVerificationService(baseUrl: string): VerificationService {
  const engine = createEngineVerificationService({ baseUrl });
  const root = baseUrl.replace(/\/+$/, '');
  const history = createStore<ScanRecord[]>('truescan.history', []);
  let nextScanId = 1;

  return {
    ...engine,
    async verifyImage(photo, location) {
      const form = new FormData();
      form.append('captured', await preparePhoto(photo), 'securecode.jpg');
      form.append('location_status', location?.status ?? 'unavailable');
      // As on a live scan: the photos of one scan are judged together, by how each was taken.
      form.append('session_id', scanSessionId());
      const note = takeCaptureNote();
      if (note) form.append('notes', note);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), VERIFY_TIMEOUT_MS);
      let response: Response;
      try {
        response = await fetch(`${root}/api/calibration/verify`, {
          method: 'POST',
          body: form,
          headers: { 'x-calibration-passcode': storedPasscode() ?? '' },
          signal: controller.signal,
        });
      } catch {
        noteCapture(note);
        throw new Error(SERVICE_MESSAGE);
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 422) throw new RetakeError(UNREADABLE_MESSAGE);
      if (response.status === 401) throw new Error('The calibration passcode was not accepted. Open Calibration and enter it again.');
      if (!response.ok) throw new Error(SERVICE_MESSAGE);
      const result = toVerificationResult(await response.json());
      // Same local history the shopper's scanner keeps, so the demo behaves identically.
      const scannedAt = new Date();
      history.write([
        {
          id: `calib-${scannedAt.getTime()}-${nextScanId++}`,
          code: result.code,
          productName: result.product?.name ?? 'SecureCode product',
          scannedAt: scannedAt.toISOString(),
          verdict: result.verdict,
        },
        ...history.read(),
      ]);
      return result;
    },
  };
}
