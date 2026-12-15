import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { Card } from '../components/ui/Card';
import { cx } from '../lib/cx';

export function SellerList({ sellers }: { sellers: string[] }) {
  const [open, setOpen] = useState(false);
  const listId = useId();
  return (
    <Card className="p-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-center gap-3 rounded-xl p-3.5 text-left"
      >
        <span className="flex-1">
          <span className="block text-[0.9rem] font-semibold">Genuine-authorised sellers</span>
          <span className="block text-[0.72rem] text-muted">Where to buy the real thing</span>
        </span>
        <ChevronDown size={18} aria-hidden="true" className={cx('transition-transform', open && 'rotate-180')} />
      </button>
      <ul id={listId} hidden={!open} className="border-t border-fill-2 px-3.5 py-1">
        {sellers.length > 0 ? (
          sellers.map((seller) => (
            <li key={seller} className="border-b border-fill-2 py-2.5 text-[0.84rem] last:border-b-0">
              {seller}
            </li>
          ))
        ) : (
          <li className="py-2.5 text-[0.84rem] text-muted">No authorised sellers listed yet.</li>
        )}
      </ul>
    </Card>
  );
}
