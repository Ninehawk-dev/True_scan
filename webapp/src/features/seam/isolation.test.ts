import { describe, expect, it } from 'vitest';

/**
 * The seal bench must not be able to touch the calibration or either scanner.
 *
 * That is a promise about every future change, not just today's code, so it is checked
 * rather than remembered. If someone later reaches for a calibration function from a seal
 * screen because it is convenient, this fails and says why.
 *
 * It reads the source rather than mocking the network on purpose: a mock proves one path
 * behaves, this proves no path exists. The sources come through Vite's own glob so the test
 * needs no filesystem access, and so a file added to the feature tomorrow is covered the
 * moment it exists, without anyone remembering to list it.
 */

// This file names every banned call in order to look for them, so it is not its own subject.
const SELF = 'isolation.test.ts';
const sources: Record<string, string> = {
  ...import.meta.glob('./*.{ts,tsx}', { eager: true, query: '?raw', import: 'default' }),
  ...import.meta.glob('../../services/seamService.ts', { eager: true, query: '?raw', import: 'default' }),
  ...import.meta.glob('../../screens/SeamCheck.tsx', { eager: true, query: '?raw', import: 'default' }),
};
const SEAM_FILES = Object.entries(sources).filter(([path]) => !path.endsWith(SELF));

/** Calls that change calibration data, the published model, or a real scan's record. */
const FORBIDDEN = [
  'submitScan', 'calibrateNow', 'checkScan', 'measureStored', 'removeScan', 'resetCalibration',
  'publishModel', 'withdrawModel', 'restoreModel',
  '/api/calibration/scans', '/api/calibration/fit', '/api/calibration/check',
  '/api/calibration/measure', '/api/calibration/reset', '/api/publish/',
  '/api/verify',
];

/** Modules the seal bench has no business importing, whatever it wants from them. */
const FORBIDDEN_IMPORTS = [
  'calibrationService', 'calibratedVerificationService', 'engineVerificationService',
  'verificationService', 'PublishPanel',
];

describe('the seal bench stays on its own side of the fence', () => {
  it('has source files to check', () => {
    // Guards against the list silently going empty and the whole suite passing vacuously.
    expect(SEAM_FILES.length).toBeGreaterThanOrEqual(5);
    expect(SEAM_FILES.every(([, source]) => source.length > 0)).toBe(true);
  });

  it('never calls anything that writes calibration data or records a scan', () => {
    for (const [file, source] of SEAM_FILES) {
      for (const needle of FORBIDDEN) {
        expect(source.includes(needle), `${file} must not reference ${needle}`).toBe(false);
      }
    }
  });

  it('imports nothing from the calibration bench or either scanner', () => {
    for (const [file, source] of SEAM_FILES) {
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((m) => m[1] as string);
      for (const path of imports) {
        for (const banned of FORBIDDEN_IMPORTS) {
          expect(path.includes(banned), `${file} must not import ${path}`).toBe(false);
        }
      }
    }
  });

  it('reaches the engine only through its own endpoints and the read-only verify', () => {
    const allowed = ['/api/seam/', '/api/calibration/verify'];
    for (const [file, source] of SEAM_FILES) {
      for (const [, path] of source.matchAll(/'(\/api\/[^']*)'/g)) {
        expect(allowed.some((prefix) => (path as string).startsWith(prefix)),
          `${file} calls ${path}, which is not one of the seal bench's endpoints`).toBe(true);
      }
    }
  });
});
