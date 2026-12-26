import { Navigate, useParams } from 'react-router-dom';
import { NightAlert } from '../features/night/NightAlert';
import { NightRegistered } from '../features/night/NightRegistered';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useVerificationService } from '../hooks/useVerificationService';
import { normalizeCode } from '../lib/code';
import { getResult } from '../lib/resultCache';

/** Screens 5 and 6 share /result/:code; the verdict picks the layout. */
export function Result() {
  const { code: rawCode = '' } = useParams();
  const photoMode = useVerificationService().mode === 'photo';
  const code = normalizeCode(rawCode);
  // Saved under the code as the service gave it: a photo that named no label is
  // kept as "unread-12", which normalising would turn into a code that was never saved.
  const result = getResult(rawCode) ?? getResult(code);
  useDocumentTitle(!result ? 'Result' : result.verdict === 'registered' ? 'Registered product' : 'Could not verify');

  if (!result) {
    // A SecureCode is checked from a photo only, so there is nothing to re-run here.
    if (photoMode) return <Navigate to="/scan" replace />;
    // No stored result (e.g. a shared link on another device): verify it now.
    return <Navigate to={`/verify/${encodeURIComponent(code)}`} replace />;
  }

  return result.verdict === 'registered' ? <NightRegistered result={result} /> : <NightAlert result={result} />;
}
