import { useCallback } from 'react';
import { useNavigate, type NavigateOptions } from 'react-router-dom';
import { openPhoneCamera, usesPhoneCamera } from '../lib/phoneCamera';
import { useVerificationService } from './useVerificationService';

/** Starts a scan from a tap: the scan page, and on an iPhone its camera already open on top. */
export function useStartScan(): (options?: NavigateOptions) => void {
  const navigate = useNavigate();
  const photoMode = useVerificationService().mode === 'photo';
  return useCallback(
    (options) => {
      if (photoMode && usesPhoneCamera()) openPhoneCamera();
      navigate('/scan', options);
    },
    [navigate, photoMode],
  );
}
