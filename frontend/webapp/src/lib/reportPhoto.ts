import { fitWithin } from './preparePhoto';

/** As many photos as the server keeps with one report (backend report_api.py). */
export const MAX_REPORT_PHOTOS = 3;
const MAX_SIDE = 1600;
/** The server refuses a longer picture text. */
const MAX_CHARS = 4_000_000;

function readAsDataUrl(blob: Blob): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** A smaller JPEG of the photo, or the photo itself where this browser can't draw it. */
async function shrink(photo: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return photo;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  } catch {
    return photo;
  }
  try {
    const canvas = document.createElement('canvas');
    const { width, height } = fitWithin(bitmap.width, bitmap.height, MAX_SIDE);
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return photo;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return (await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8))) ?? photo;
  } finally {
    bitmap.close();
  }
}

/** A photo as the report sends it, or null when it can't be read or is too large. */
export async function reportPhoto(photo: Blob): Promise<string | null> {
  const url = await readAsDataUrl(await shrink(photo));
  return url && url.length <= MAX_CHARS ? url : null;
}
