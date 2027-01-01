import type { ReviewStatus } from '../lib/types';

const STATUSES: { value: ReviewStatus; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'investigating', label: 'Investigating' },
  { value: 'closed', label: 'Closed' },
];

export const statusLabel = (status: ReviewStatus) => STATUSES.find((s) => s.value === status)?.label ?? status;

/** Where a flagged label or a shopper's report stands. Saved as soon as it is changed. */
export default function StatusSelect({ id, value, label, onChange }: { id: string; value: ReviewStatus; label: string; onChange(value: ReviewStatus): void }) {
  return (
    <select id={id} aria-label={label} value={value} onChange={(e) => onChange(e.target.value as ReviewStatus)} className="btn small">
      {STATUSES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
}
