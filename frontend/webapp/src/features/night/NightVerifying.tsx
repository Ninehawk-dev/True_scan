import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { useDocumentTitle } from '../../hooks/useDocumentTitle';
import { useStartScan } from '../../hooks/useStartScan';
import { useVerification } from '../../hooks/useVerification';
import { captureMode } from '../../lib/capturePath';
import { captureSource, PHOTO_CODE, takePendingCapture } from '../../lib/captureStore';
import { locationForScan } from '../../lib/location';
import { resultPath, saveResult } from '../../lib/resultCache';
import { lastRetake } from '../../lib/retakes';
import type { LocationReading, RetakeReason } from '../../lib/types';
import { useNightShell } from './useNightShell';
import { hide, reducedMotion, say, scan } from './verdictMark';

/** Plain lines, slow enough to read, so the screen never looks stopped. */
const LINES = [
  { at: 0, text: 'Checking this code' },
  { at: 4000, text: 'Still checking' },
  { at: 7000, text: 'Almost there' },
];
const SLOW_AT = 10_000;
const SLOW_LINE = 'Your connection is slow. You can keep waiting.';

/**
 * Advice a shopper can follow with the phone already up: the live scanner opens at once and repeats it.
 * It takes the next photo by itself a moment later, so advice about the light (find daylight, turn off
 * the torch) keeps its own page and a button: otherwise the same bad light is photographed again.
 */
const FOLLOWED_AT_ONCE: ReadonlySet<RetakeReason> = new Set(['photo_far', 'photo_soft', 'photo_video', 'label_not_found', 'grids_unclear']);

/** Where the next photo is taken when no tap is needed first, or null to show the advice on its own page. */
function nextPhotoPage(): string | null {
  if (captureSource() === 'upload') return '/scan/manual';
  if (captureMode() === 'camera') return '/scan';
  const reason = lastRetake()?.reason;
  return reason && FOLLOWED_AT_ONCE.has(reason) ? '/scan' : null;
}

/** The wait, in the night materials: the shopper's own photo with the check running over it. */
export function NightVerifying() {
  useDocumentTitle('Checking this code');
  const { code = '' } = useParams();
  const navigate = useNavigate();
  const startScan = useStartScan();
  const { state, verify, verifyPhoto } = useVerification();
  const isPhoto = code === PHOTO_CODE;
  const startedFor = useRef<string | null>(null);
  const keepMark = useRef(false);
  const photo = useRef<Blob | null>(null);
  const location = useRef<LocationReading | undefined>(undefined);
  const [missingPhoto, setMissingPhoto] = useState(false);
  const [line, setLine] = useState(0);
  const [slow, setSlow] = useState(false);
  const [still] = useState(reducedMotion);
  useNightShell();

  // The mark lives above the router, so the result screen continues this exact
  // motion instead of starting its own.
  useEffect(() => {
    scan('Checking this code', 'This only takes a moment');
    return () => {
      // The result screen takes it over; anything else leaves the flow.
      if (!keepMark.current) hide();
    };
  }, []);

  // Identical to the live screen's flow: take the photo handed over by the camera,
  // use the position if it is already in hand, and verify.
  useEffect(() => {
    if (startedFor.current === code) return;
    startedFor.current = code;
    if (!isPhoto) {
      void verify(code);
      return;
    }
    photo.current = takePendingCapture();
    const shot = photo.current;
    if (!shot) {
      setMissingPhoto(true);
      return;
    }
    void locationForScan().then((reading) => {
      location.current = reading;
      void verifyPhoto(shot, reading);
    });
  }, [code, isPhoto, verify, verifyPhoto]);

  useEffect(() => {
    if (state.status === 'error') {
      hide();
      return;
    }
    const timers = [
      ...LINES.slice(1).map((entry, index) =>
        window.setTimeout(() => {
          setLine(index + 1);
          say(entry.text, 'This only takes a moment');
        }, entry.at),
      ),
      window.setTimeout(() => {
        setSlow(true);
        say('Taking longer than usual', SLOW_LINE);
      }, SLOW_AT),
    ];
    return () => timers.forEach(window.clearTimeout);
  }, [state.status]);

  useEffect(() => {
    if (state.status !== 'done') return;
    keepMark.current = true;
    saveResult(state.result);
    // replace: Back from the result must not land on this screen.
    // `fresh` tells the result screen the verdict has just arrived, so its entry plays.
    navigate(resultPath(state.result), { replace: true, state: { fresh: true } });
  }, [state, navigate]);

  // Reloaded /verify/photo: the photo lived in memory only.
  if (missingPhoto) return <Navigate to="/scan" replace />;

  const uploaded = captureSource() === 'upload';
  const another = (
    <button
      key="another"
      type="button"
      className="night-btn night-btn-wire"
      onClick={() => (uploaded ? navigate('/scan/manual', { replace: true }) : startScan({ replace: true, sameScan: true }))}
    >
      {uploaded ? 'Choose another photo' : 'Take another photo'}
    </button>
  );

  if (state.status === 'error') {
    // The server asked for another photo: straight to where it is taken, which shows what to change.
    const next = isPhoto && state.retake ? nextPhotoPage() : null;
    if (next) return <Navigate to={next} replace />;
    return (
      <div className="night night-verify">
        <div className="night-verify-body" role="alert">
          <h1 className="night-verify-line">
            {!isPhoto ? "Couldn't verify right now" : state.retake ? 'One more photo, please' : "We couldn't check that photo"}
          </h1>
          <p className="night-verify-note">{state.message}</p>
          {isPhoto && !state.retake && photo.current && <p className="night-verify-note">Your photo is still here.</p>}
          <div className="night-actions night-verify-actions">
            {isPhoto ? (
              <>
                {/* Only when the photo never got an answer (no connection, a server fault). When the
                    server asked for another photo, the same one must not be sent again. */}
                {photo.current && !state.retake && (
                  <button
                    type="button"
                    className="night-btn night-btn-gold"
                    onClick={() => {
                      if (photo.current) void verifyPhoto(photo.current, location.current);
                    }}
                  >
                    Try this photo again
                  </button>
                )}
                {another}
              </>
            ) : (
              <>
                <button type="button" className="night-btn night-btn-wire" onClick={() => void verify(code)}>
                  Try again
                </button>
                <button
                  type="button"
                  className="night-btn night-btn-wire"
                  onClick={() => navigate('/scan/manual', { replace: true })}
                >
                  Enter code manually
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="night night-verify">
      {/* The mark and its line are drawn above the router; this screen holds the way out. */}
      <div className="night-verify-body" role="status">
        {/* The mark says this visually but is aria-hidden, so the heading lives here. With Reduce
            Motion on there is no mark at all, and this screen was blank: the heading is then shown. */}
        <h1 className={still ? 'night-verify-line' : 'sr-only'}>{slow ? 'Taking longer than usual' : LINES[line]?.text}</h1>
        {still && <p className="night-verify-note">{slow ? SLOW_LINE : 'This only takes a moment'}</p>}
        {slow && (
          <div className="night-actions night-verify-actions">{another}</div>
        )}
      </div>
    </div>
  );
}
