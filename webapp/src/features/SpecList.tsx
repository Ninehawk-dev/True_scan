import { Card } from '../components/ui/Card';
import { KeyValueRow } from '../components/ui/KeyValueRow';

export interface SpecItem {
  label: string;
  value?: string;
}

/** Label/value spec card; rows without a value are left out. */
export function SpecList({ items, className }: { items: SpecItem[]; className?: string }) {
  const rows = items.filter((item): item is SpecItem & { value: string } => Boolean(item.value));
  return (
    <Card className={className}>
      <dl>
        {rows.map((row) => (
          <KeyValueRow key={row.label} label={row.label} value={row.value} />
        ))}
      </dl>
    </Card>
  );
}
