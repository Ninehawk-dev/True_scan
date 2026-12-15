import type { ScanRecord } from '../lib/types';
import type { HistoryStore } from '../services/verificationService';

export function memoryHistory(initial: ScanRecord[] = []): HistoryStore {
  let records = initial;
  return {
    read: () => records,
    write: (next) => {
      records = next;
    },
  };
}
