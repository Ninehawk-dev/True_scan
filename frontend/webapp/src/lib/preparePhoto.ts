/** Longest side sent to the engine. 12 MP phone photos (4032 px) pass through at full size. */
export const MAX_UPLOAD_SIDE = 4096;

export function fitWithin(width: number, height: number, max = MAX_UPLOAD_SIDE): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/**
 * Re-encode a photo as JPEG for the engine. The browser decodes whatever the
 * device produced, including iPhone HEIC, which the engine can't open, and
 * applies EXIF rotation; oversized photos are scaled down. A JPEG or PNG that
 * needs no resizing is sent untouched (the scanner sends colour-matrix labels as
 * PNG, because JPEG halves the colour detail their grids are read by), and the
 * original is sent if this browser can't decode it.
 */
export async function preparePhoto(photo: Blob): Promise<Blob> {
  if (typeof createImageBitmap !== 'function') return photo;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(photo, { imageOrientation: 'from-image' });
  } catch {
    return photo;
  }
  try {
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const lossless = photo.type === 'image/png';
    if ((photo.type === 'image/jpeg' || lossless) && width === bitmap.width && height === bitmap.height) return photo;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return photo;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const jpeg = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    return jpeg ?? photo;
  } finally {
    bitmap.close();
  }
}
