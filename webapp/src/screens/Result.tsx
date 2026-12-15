import { Navigate, useParams } from 'react-router-dom';
import { NightAlert } from '../features/night/NightAlert';
import { NightGenuine } from '../features/night/NightGenuine';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { normalizeCode } from '../lib/code';
import { getResult } from '../lib/resultCache';

/** Screens 5 and 6 share /result/:code; the verdict picks the layout. */
export function Result() {
  const { code: rawCode = '' } = useParams();
  const code = normalizeCode(rawCode);
  const result = getResult(code);
  useDocumentTitle(!result ? 'Result' : result.verdict === 'authentic' ? 'Genuine product' : 'Could not verify');

  // No stored result (e.g. a shared link on another device): verify it now.
  if (!result) return <Navigate to={`/verify/${encodeURIComponent(code)}`} replace />;

  return result.verdict === 'authentic' ? <NightGenuine result={result} /> : <NightAlert result={result} />;
}
