// The shopper's scanner, judged by the calibration instead of the engine's thresholds.
// Everything else — product details, offers, journey, reports — goes through the ordinary engine
// service, so the flow a demo shows is the real one. Scans made this way are not recorded by the
// engine and never join the calibration data.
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
        throw new Error(SERVICE_MESSAGE);
      } finally {
        clearTimeout(timer);
      }
      if (response.status === 422) throw new Error(UNREADABLE_MESSAGE);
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
