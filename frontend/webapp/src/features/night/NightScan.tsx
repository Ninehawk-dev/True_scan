import { Suspense, lazy, useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LocationConsent } from '../LocationConsent';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useLocationConsent } from '../../hooks/useLocationConsent';
import { useVerificationService } from '../../hooks/useVerificationService';
import { PHOTO_CODE, setPendingCapture } from '../../lib/captureStore';
import { normalizeCode } from '../../lib/code';
import { startLocationFix } from '../../lib/location';
import { lastRetake } from '../../lib/retakes';
import { isCalibratedDemo } from '../../services/demoMode';
import { NightTopBar } from './NightTopBar';
import { TestScannerNote } from './TestScannerNote';
import { useNightShell } from './useNightShell';

// The same lazy chunks the live screen uses: the camera itself is not duplicated.
const CameraScanner = lazy(() =>
  import('../CameraScanner').then((module) => ({ default: module.CameraScanner })),
);
const LabelPhoto = lazy(() => import('../LabelPhoto').then((module) => ({ default: module.LabelPhoto })));

/** The scan screen in the night materials. The viewfinder is the live component, unchanged. */
export function NightScan() {
  useDocumentTitle('Scan');
  const navigate = useNavigate();
  const service = useVerificationService();
  const photoMode = service.mode === 'photo';
  const consent = useLocationConsent();
  const { skipped } = consent;
  const [retake] = useState(lastRetake);
  useNightShell();

  const goToManual = useCallback(() => navigate('/scan/manual'), [navigate]);
  const handleDetected = useCallback(
    (raw: string) => navigate(`/verify/${encodeURIComponent(normalizeCode(raw))}`),
    [navigate],
  );
  const handlePhoto = useCallback(
    (photo: Blob) => {
      setPendingCapture(photo);
      // A fresh position for this very scan (the browser hands back a recent one at once).
      if (!skipped) void startLocationFix();
      // replace: Back from the check must not land on a scanner that takes another photo by itself.
      navigate(`/verify/${PHOTO_CODE}`, { replace: true });
    },
    [navigate, skipped],
  );

  const title = photoMode ? 'Scan the SecureCode' : 'Scan product code';

  if (photoMode && consent.state !== 'ready') {
    return (
      <div className="night">
        <NightTopBar title={title} />
        <div className="night-body night-camera">
          {consent.state === 'ask' || consent.state === 'waiting' || consent.state === 'help' ? (
            <LocationConsent
              state={consent.state}
              failure={consent.failure}
              onAllow={() => void consent.allow()}
              onRetry={() => void consent.retry()}
              onSkip={consent.skip}
            />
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
        {isCalibratedDemo() && <TestScannerNote />}
        {photoMode && skipped && (
          <div className="night-card night-row">
            <span className="night-note">This scan will go without a location. You can still check your product.</span>
            <button type="button" className="night-link" onClick={() => void consent.retry()}>
              Turn on
            </button>
          </div>
        )}
        <Suspense fallback={<p role="status" className="night-empty">Starting camera…</p>}>
          {photoMode ? <LabelPhoto onCapture={handlePhoto} retake={retake} /> : <CameraScanner onDetected={handleDetected} onManualEntry={goToManual} />}
        </Suspense>
        <button type="button" className="night-btn night-btn-wire" onClick={goToManual}>
          {photoMode ? 'Having trouble? Upload a photo instead' : "Can't scan? Enter code manually"}
        </button>
      </div>
    </div>
  );
}
