import { useState } from 'react';
import { Chip } from '../components/ui/Chip';
import type { ScanRecord } from '../lib/types';
import { isRegisteredVerdict } from '../lib/verdict';
import { HistoryItem } from './HistoryItem';

type Filter = 'all' | 'registered' | 'unconfirmed';

const FILTERS: Array<{ id: Filter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'registered', label: 'Registered' },
  { id: 'unconfirmed', label: 'Not confirmed' },
];

interface HistoryListProps {
  records: ScanRecord[];
  /** The page of each row's own answer, by row id. A row without one can't be opened. */
  paths: Map<string, string>;
  onOpen: (path: string) => void;
}

export function HistoryList({ records, paths, onOpen }: HistoryListProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const visible = records.filter(
    (record) => filter === 'all' || (filter === 'registered') === isRegisteredVerdict(record.verdict),
  );

  return (
    <>
      <div role="group" aria-label="Filter scans" className="mb-1.5 flex gap-2">
        {FILTERS.map(({ id, label }) => (
          <Chip key={id} selected={filter === id} onClick={() => setFilter(id)}>
            {label}
          </Chip>
        ))}
      </div>
      {visible.length > 0 ? (
        <ul aria-label="Scans">
          {visible.map((record) => {
            const path = paths.get(record.id);
            return <HistoryItem key={record.id} record={record} onOpen={path ? () => onOpen(path) : undefined} />;
          })}
        </ul>
      ) : (
        <p className="py-8 text-center text-[0.84rem] text-muted">
          {filter === 'registered' ? 'No registered scans yet.' : 'No scans that could not be confirmed.'}
        </p>
      )}
    </>
  );
}
