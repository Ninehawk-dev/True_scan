import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { captureMode } from '../lib/capturePath';
import { locationPermission, locationSettled } from '../lib/location';
import { isPhone, openPhoneCamera } from '../lib/phoneCamera';
import { endScan } from '../lib/retakes';
import { useVerificationService } from './useVerificationService';

interface StartScanOptions {
  replace?: boolean;
  /** Another photo of the product being checked, not a new product: its tries and advice carry on. */
  sameScan?: boolean;
}

/**
 * Starts a scan from a tap: the scan page, with the phone's own camera already open on top where that is
 * how this phone takes the photo. While the location is still to be asked, the page asks it first and
 * the camera opens from its button: a question behind an open camera is never seen.
 */
export function useStartScan(): (options?: StartScanOptions) => void {
  const navigate = useNavigate();
  const photoMode = useVerificationService().mode === 'photo';

  // Asked ahead of the tap: a browser opens the camera only inside the tap, with no time to look this up.
  useEffect(() => {
    if (photoMode) void locationPermission();
  }, [photoMode]);

  return useCallback(
    ({ replace = false, sameScan = false } = {}) => {
      if (!sameScan) endScan();
      if (photoMode && captureMode() === 'camera' && isPhone() && locationSettled()) openPhoneCamera();
      navigate('/scan', { replace });
    },
    [navigate, photoMode],
  );
}