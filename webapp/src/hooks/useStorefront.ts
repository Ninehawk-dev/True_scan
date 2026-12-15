import { useEffect, useState } from 'react';
import { fetchStorefront, type Storefront } from '../services/storefrontService';

/** Loads after the verdict is already on screen. Absent or slow means the screen simply stays as it is. */
export function useStorefront(productId: string | undefined, skip = false): Storefront | null {
  const [storefront, setStorefront] = useState<Storefront | null>(null);
  useEffect(() => {
    if (!productId || skip) {
      setStorefront(null);
      return;
    }
    let cancelled = false;
    void fetchStorefront(productId).then((found) => {
      if (!cancelled) setStorefront(found);
    });
    return () => {
      cancelled = true;
    };
  }, [productId, skip]);
  return storefront;
}
