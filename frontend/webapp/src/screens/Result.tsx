import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { NightAlert } from '../features/night/NightAlert';
import { NightRegistered } from '../features/night/NightRegistered';
import { useVerificationService } from '../hooks/useVerificationService';
import { normalizeCode } from '../lib/code';
import { getResult, getScan } from '../lib/resultCache';

/** Screens 5 and 6 share /result/:code; the verdict picks the layout. `?scan=` names one check of that code. */
export function Result() {
  const { code: rawCode = '' } = useParams();
  const [params] = useSearchParams();
  const photoMode = useVerificationService().mode === 'photo';
  const code = normalizeCode(rawCode);
  const scanId = params.get('scan');
  // Saved under the code as the service gave it: a photo that named no label is
  // kept as "unread-12", which normalising would turn into a code that was never saved.
  const result = scanId ? getScan(scanId) : (getResult(rawCode) ?? getResult(code));

  if (!result) {
    // That one check is no longer kept here. Another check of the same code may have ended differently.
    if (scanId) return <Navigate to="/history" replace />;
    // A SecureCode is checked from a photo only, so there is nothing to re-run here.
    if (photoMode) return <Navigate to="/scan" replace />;
    // No stored result (e.g. a shared link on another device): verify it now.
    return <Navigate to={`/verify/${encodeURIComponent(code)}`} replace />;
  }

  return result.verdict === 'registered' ? <NightRegistered result={result} /> : <NightAlert result={result} />;
}
