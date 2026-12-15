import { Card } from '../components/ui/Card';
import { Pill } from '../components/ui/Pill';
import { Placeholder } from '../components/ui/Placeholder';
import type { Product } from '../lib/types';

interface ProductSummaryCardProps {
  product: Product;
  firstScan?: boolean;
  /** Line above the name, e.g. to say a flagged code only claims this product. */
  caption?: string;
  className?: string;
}

export function ProductSummaryCard({ product, firstScan = false, caption, className }: ProductSummaryCardProps) {
  const image = product.images[0];
  return (
    <Card className={className}>
      <div className="flex items-center gap-3">
        {image ? (
          <img src={image} alt="" className="h-16 w-16 flex-none rounded-[10px] object-cover" />
        ) : (
          <Placeholder className="h-16 w-16 flex-none" label="Product image" />
        )}
        <div className="min-w-0 flex-1">
          {caption && <p className="text-[0.72rem] text-muted">{caption}</p>}
          <p className="font-semibold">{product.name}</p>
          <p className="text-[0.72rem] text-muted">{[product.brand, product.volume].filter(Boolean).join(' · ')}</p>
          {firstScan && (
            <div className="mt-1.5">
              <Pill tone="ok">
                <span aria-hidden="true">●</span>
                First scan of this code
              </Pill>
            </div>
          )}
        </div>
      </div>
    </Card>
  );
}
