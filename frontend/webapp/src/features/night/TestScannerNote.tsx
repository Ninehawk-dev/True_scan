import { setCalibratedDemo } from '../../services/demoMode';

/**
 * Shown on the scan page while this tab runs the calibrated scanner. It looks exactly like the shopper's, so
 * without this a tester can't tell which of the two gave an answer (28 Dec).
 */
export function TestScannerNote() {
  const leave = () => {
    setCalibratedDemo(false);
    // The service that answers is chosen when the page loads.
    window.location.assign(`${import.meta.env.BASE_URL}scan`);
  };

  return (
    <div role="note" className="night-card night-row">
      <span className="night-note">Test scanner. Your calibration helps to decide here, and nothing is recorded.</span>
      <button type="button" className="night-link" onClick={leave}>
        Normal scanner
      </button>
    </div>
  );
}
