import { Pill } from '../components/ui/Pill';
import { Placeholder } from '../components/ui/Placeholder';
import { formatScanTime } from '../lib/format';
import type { ScanRecord } from '../lib/types';

interface HistoryItemProps {
  record: ScanRecord;
  onOpen: (record: ScanRecord) => void;
}

export function HistoryItem({ record, onOpen }: HistoryItemProps) {
  const genuine = record.verdict === 'authentic';
  return (
    <li className="border-b border-fill-2 last:border-b-0">
      <button
        type="button"
        onClick={() => onOpen(record)}
        className="flex w-full items-center gap-3 py-3 text-left hover:opacity-75"
      >
        <Placeholder decorative className="h-[46px] w-[46px] flex-none" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.88rem] font-semibold">{record.productName}</span>
          <span className="block text-[0.72rem] text-muted">{formatScanTime(record.scannedAt)}</span>
        </span>
        <Pill tone={genuine ? 'ok' : 'bad'} label={genuine ? 'Genuine' : 'Flagged'}>
          {genuine ? '✓' : '⚠'}
        </Pill>
      </button>
    </li>
  );
}
