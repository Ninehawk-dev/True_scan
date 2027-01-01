import { Pill } from '../components/ui/Pill';
import { expiryState } from '../lib/expiry';
import { formatScanTime } from '../lib/format';
import { UNKNOWN_PRODUCT } from '../lib/recordScan';
import type { ScanRecord } from '../lib/types';
import { isRegisteredVerdict } from '../lib/verdict';

interface HistoryItemProps {
  record: ScanRecord;
  /** Absent when this check's own answer is no longer on the phone. */
  onOpen?: () => void;
}

/** Older versions of the app gave a check without a product this name. */
const OLD_UNKNOWN = 'SecureCode product';

export function HistoryItem({ record, onOpen }: HistoryItemProps) {
  const registered = isRegisteredVerdict(record.verdict);
  // A registered pack that must not be used is not shown in green.
  const warning = !registered ? 'Not confirmed' : record.recalled ? 'Recalled' : expiryState(record.expiryDate).state === 'expired' ? 'Expired' : null;
  const row = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.88rem] font-semibold">
          {record.productName === OLD_UNKNOWN ? UNKNOWN_PRODUCT : record.productName}
        </span>
        <span className="block text-[0.72rem] text-muted">{formatScanTime(record.scannedAt)}</span>
      </span>
      <Pill tone={warning ? 'bad' : 'ok'}>
        <span aria-hidden="true">{warning ? '⚠' : '✓'}</span>
        {warning ?? 'Registered'}
      </Pill>
    </>
  );
  return (
    <li className="border-b border-fill-2 last:border-b-0">
      {onOpen ? (
        <button type="button" onClick={onOpen} className="flex min-h-[56px] w-full items-center gap-3 py-3 text-left hover:opacity-75">
          {row}
        </button>
      ) : (
        <div className="py-3">
          <div className="flex items-center gap-3">{row}</div>
          <p className="mt-1 text-[0.72rem] text-muted">The details of this older check are no longer on this phone.</p>
        </div>
      )}
    </li>
  );
}
