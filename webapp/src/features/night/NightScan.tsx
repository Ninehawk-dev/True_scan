import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LocationConsent } from '../LocationConsent';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useLocationConsent } from '../../hooks/useLocationConsent';
import { useVerificationService } from '../../hooks/useVerificationService';
import { PHOTO_CODE, setPendingCapture } from '../../lib/captureStore';
import { normalizeCode } from '../../lib/code';
import { locationChoice, requestLocationPermission, startLocationFix } from '../../lib/location';
import { NightTopBar } from './NightTopBar';
import { useNightShell } from './useNightShell';

// The same lazy chunks the live screen uses: the camera itself is not duplicated.
const CameraScanner = lazy(() =>
  import('../CameraScanner').then((module) => ({ default: module.CameraScanner })),
);
const LabelCapture = lazy(() => import('../LabelCapture').then((module) => ({ default: module.LabelCapture })));

/** The scan screen in the night materials. The viewfinder is the live component, unchanged. */
export function NightScan() {
  useDocumentTitle('Scan');
  const navigate = useNavigate();
  const service = useVerificationService();
  const photoMode = service.mode === 'photo';
  const consent = useLocationConsent();
  const [locationOff, setLocationOff] = useState(false);
  useNightShell();

  const goToManual = useCallback(() => navigate('/scan/manual'), [navigate]);
  const handleDetected = useCallback(
    (raw: string) => navigate(`/verify/${encodeURIComponent(normalizeCode(raw))}`),
    [navigate],
  );
  const handlePhoto = useCallback(
    (photo: Blob) => {
      setPendingCapture(photo);
      navigate(`/verify/${PHOTO_CODE}`);
    },
    [navigate],
  );

  // Once the device's answer is known, start the GPS fix so it's ready by upload.
  useEffect(() => {
    if (!photoMode || consent.state !== 'done') return;
    setLocationOff(locationChoice() === 'declined');
    startLocationFix();
  }, [photoMode, consent.state]);

  const title = photoMode ? 'Scan the SecureCode' : 'Scan product code';

  if (photoMode && consent.state !== 'done') {
    return (
      <div className="night">
        <NightTopBar title={title} />
        <div className="night-body night-camera">
          {consent.state === 'ask' ? (
            <LocationConsent onAllow={consent.allow} onDecline={consent.decline} />
          ) : (
            <p role="status" className="night-empty">
              Getting ready…
            </p>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="night">
      <NightTopBar title={title} />
      <div className="night-body night-camera">
        {photoMode && locationOff && (
          <div className="night-card night-row">
            <span className="night-note">Location is off on this phone. You can still check your product.</span>
            <button
              type="button"
              className="night-link"
              onClick={() => {
                requestLocationPermission();
                setLocationOff(false);
              }}
            >
              Turn on
            </button>
          </div>
        )}
        <Suspense fallback={<p role="status" className="night-empty">Starting camera…</p>}>
          {photoMode ? <LabelCapture onCapture={handlePhoto} /> : <CameraScanner onDetected={handleDetected} onManualEntry={goToManual} />}
        </Suspense>
        <button type="button" className="night-btn night-btn-wire" onClick={goToManual}>
          {photoMode ? 'Having trouble? Upload a photo instead' : "Can't scan? Enter code manually"}
        </button>
      </div>
    </div>
  );
}
