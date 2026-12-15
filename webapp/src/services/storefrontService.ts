// What a brand chose to show after a genuine scan. Asked for separately, after verification has
// already succeeded, so it can never delay or break a scan.
import { storedPasscode } from './calibrationService';

const BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');
const TIMEOUT_MS = 6000;

export interface RelatedProduct {
  name: string;
  url: string;
  image_url?: string;
}

export interface Storefront {
  brandName?: string;
  videoId?: string;
  images: string[];
  storeUrl?: string;
  storeLabel?: string;
  related: RelatedProduct[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

/** Null whenever there is nothing to show — which is the normal case. */
export async function fetchStorefront(productId: string, fetchImpl: typeof fetch = fetch): Promise<Storefront | null> {
  if (!BASE || !productId) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const passcode = storedPasscode();
    const response = await fetchImpl(`${BASE}/api/products/${encodeURIComponent(productId)}/storefront`, {
      signal: controller.signal,
      headers: passcode ? { 'x-calibration-passcode': passcode } : {},
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    const raw = isObject(body) ? body.storefront : null;
    if (!isObject(raw)) return null;
    const images = Array.isArray(raw.images) ? raw.images.filter((i): i is string => typeof i === 'string') : [];
    const related = Array.isArray(raw.related)
      ? raw.related.flatMap((item) => {
          if (!isObject(item)) return [];
          const name = text(item.name);
          const url = text(item.url);
          return name && url ? [{ name, url, image_url: text(item.image_url) }] : [];
        })
      : [];
    const storefront: Storefront = {
      brandName: text(raw.brand_name),
      videoId: text(raw.video_id),
      images,
      storeUrl: text(raw.store_url),
      storeLabel: text(raw.store_label),
      related,
    };
    const empty = !storefront.videoId && images.length === 0 && !storefront.storeUrl && related.length === 0;
    return empty ? null : storefront;
  } catch {
    return null; // a missing storefront is normal; never surface it as an error
  } finally {
    clearTimeout(timer);
  }
}
