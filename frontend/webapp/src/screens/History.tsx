import { History as HistoryIcon } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { ErrorState } from '../components/ui/ErrorState';
import { LoadingState } from '../components/ui/LoadingState';
import { TopBar } from '../components/ui/TopBar';
import { HistoryList } from '../features/HistoryList';
import { useAsync } from '../hooks/useAsync';
import { useDocumentTitle } from '../hooks/useDocumentTitle';
import { useStartScan } from '../hooks/useStartScan';
import { useVerificationService } from '../hooks/useVerificationService';
import { pathsForRecords } from '../lib/resultCache';

export function History() {
  useDocumentTitle('Scan history');
  const navigate = useNavigate();
  const startScan = useStartScan();
  const service = useVerificationService();
  const state = useAsync(() => service.getHistory(), [service]);

  return (
    <>
      <TopBar title="Scan history" />
      <div className="flex-1 px-[18px] pb-3 pt-[18px]">
        {state.status === 'loading' && <LoadingState label="Loading scan history" />}
        {state.status === 'error' && <ErrorState title="We couldn't load your history" message={state.message} />}
        {state.status === 'success' &&
          (state.data.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-12 text-center">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-fill-2 text-ink">
                <HistoryIcon size={28} aria-hidden="true" />
              </span>
              <p className="text-[0.9rem] font-semibold">No scans yet — verify your first product.</p>
              <Button onClick={() => startScan()}>Verify a product</Button>
            </div>
          ) : (
            <HistoryList
              records={state.data}
              paths={pathsForRecords(state.data)}
              onOpen={(path) => navigate(path)}
            />
          ))}
      </div>
    </>
  );
}
