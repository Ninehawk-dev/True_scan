// Calibrated demo mode: the shopper's scanner, with verdicts from the calibration.
// It lasts for this browser tab only, and is behind the calibration passcode.
const KEY = 'truescan.calibratedDemo';

export function isCalibratedDemo(): boolean {
  try {
    return sessionStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
}

export function setCalibratedDemo(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(KEY, 'on');
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private browsing: demo mode simply won't start.
  }
}
