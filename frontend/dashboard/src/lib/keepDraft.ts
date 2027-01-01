import { useEffect, useRef } from 'react';
import { clearDraft, saveDraft } from './draft';
import { useSession } from './session';

/** Where this person's half-filled form of one kind is kept: never shared between people or brands. */
export function useDraftKey(kind: string): string {
  const { account, viewBrand } = useSession();
  return `${kind}.${account?.username ?? ''}.${viewBrand?.id ?? account?.brand_id ?? ''}`;
}

/** Keeps `value` while the form holds typed work. Clear it yourself once it is saved or thrown away. */
export function useKeepDraft(key: string, value: unknown, changed: boolean): void {
  const text = JSON.stringify(value);
  const kept = useRef(false);
  useEffect(() => {
    if (changed) saveDraft(key, JSON.parse(text));
    else if (kept.current) clearDraft(key);
    kept.current = changed;
  }, [key, text, changed]);
}
