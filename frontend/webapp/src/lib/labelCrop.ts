import { locateColourLabel, MIN_CELL_PX, type Box } from './colourGuide';

/**
 * Turns a picture (a camera still, the best video frame, or a photo from the phone's camera app) into
 * the photo sent to the engine. A colour-matrix label is found on a small copy, judged there (too small,
 * glare), and cut from the full picture with a margin, at no more pixels per grid cell than the engine
 * uses: a 50 MP still becomes a few hundred KB, and a hopeless picture never leaves the phone. Nothing
 * is sharpened or enhanced: the engine compares fine print detail, and invented detail would make a
 * copy look like an original.
 */

/** Side of the copy the label is looked for in. */
export const LOCATE_PX = 640;
/** The engine reads the grids and the pattern well at this many px per grid cell; more is just weight. */
export const MAX_SENT_CELL_PX = 20;
/** Room left around the grids on each side, as a share of their extent. */
const CROP_MARGIN = 0.25;
/** Paper burnt out by glare: every channel at least this bright. */
const GLARE_LEVEL = 250;
const MAX_GLARE_SHARE = 0.03;
/** A picture without a colour label is sent whole, no larger than this (a classic label needs far less). */
const MAX_PLAIN_SIDE = 2400;

export interface Square {
  sx: number;
  sy: number;
  side: number;
}

export type PreparedPhoto =
  | { kind: 'photo'; photo: Blob; colour: boolean }
  | { kind: 'retake'; hint: string };

/** The middle square of a picture: where the shopper aimed. */
export function centralSquare(width: number, height: number): Square {
  const side = Math.min(width, height);
  return { sx: (width - side) / 2, sy: (height - side) / 2, side };
}

/**
 * The square to cut from the full picture around grids found at `box` (in LOCATE_PX px of `region`),
 * with a margin, kept inside the picture.
 */
export function cropAround(box: Box, region: Square, width: number, height: number): Square {
  const scale = region.side / LOCATE_PX;
  const extent = Math.max(box.x1 - box.x0, box.y1 - box.y0) * scale;
  const side = Math.min(extent * (1 + 2 * CROP_MARGIN), width, height);
  const cx = region.sx + ((box.x0 + box.x1) / 2) * scale;
  const cy = region.sy + ((box.y0 + box.y1) / 2) * scale;
  const sx = Math.min(Math.max(cx - side / 2, 0), width - side);
  const sy = Math.min(Math.max(cy - side / 2, 0), height - side);
  return { sx, sy, side };
}

/** How much to shrink a crop so a grid cell is at most MAX_SENT_CELL_PX px. */
export function sentScale(cellPx: number): number {
  return cellPx > 0 ? Math.min(1, MAX_SENT_CELL_PX / cellPx) : 1;
}

/** Share of the grids' area burnt out by glare. */
export function glareShare(data: Uint8ClampedArray, size: number, box: Box): number {
  let glare = 0;
  let total = 0;
  for (let y = Math.max(0, Math.floor(box.y0)); y < Math.min(size, Math.ceil(box.y1)); y += 2) {
    for (let x = Math.max(0, Math.floor(box.x0)); x < Math.min(size, Math.ceil(box.x1)); x += 2) {
      const o = (y * size + x) * 4;
      total++;
      if (Math.min(data[o] ?? 0, data[o + 1] ?? 0, data[o + 2] ?? 0) >= GLARE_LEVEL) glare++;
    }
  }
  return total > 0 ? glare / total : 0;
}

type Picture = ImageBitmap | HTMLCanvasElement;

function encode(picture: Picture, crop: Square, scale: number, quality: number): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(crop.side * scale));
  canvas.height = canvas.width;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.resolve(null);
  ctx.drawImage(picture, crop.sx, crop.sy, crop.side, crop.side, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
}

export interface PrepareOptions {
  /**
   * What to send when no colour label is found: 'whole' sends the picture as it is (a camera-app photo,
   * which the engine searches itself, or a video frame already cut to the frame); a function gives the
   * part of a picture of that size to send (a camera still, cut to what was under the frame).
   */
  otherwise: 'whole' | ((width: number, height: number) => Square);
}

/** The photo to send for a picture, or a reason to take it again. */
export async function prepareLabelPhoto(source: Blob | HTMLCanvasElement, options: PrepareOptions): Promise<PreparedPhoto> {
  let picture: Picture;
  if (source instanceof Blob) {
    if (typeof createImageBitmap !== 'function') return { kind: 'photo', photo: source, colour: false };
    try {
      picture = await createImageBitmap(source, { imageOrientation: 'from-image' });
    } catch {
      return { kind: 'photo', photo: source, colour: false };
    }
  } else picture = source;

  try {
    const { width, height } = picture;
    const region = centralSquare(width, height);
    const small = document.createElement('canvas');
    small.width = LOCATE_PX;
    small.height = LOCATE_PX;
    const ctx = small.getContext('2d');
    if (ctx) {
      ctx.drawImage(picture, region.sx, region.sy, region.side, region.side, 0, 0, LOCATE_PX, LOCATE_PX);
      const data = ctx.getImageData(0, 0, LOCATE_PX, LOCATE_PX).data;
      const found = locateColourLabel(data, LOCATE_PX, region.side);
      const whole = found.guide.kind === 'ok' || found.guide.kind === 'too_far' || found.guide.kind === 'too_close';
      if (found.box && whole) {
        const cellPx = found.cellPx * (region.side / LOCATE_PX);
        if (cellPx < MIN_CELL_PX) return { kind: 'retake', hint: 'Move closer — the SecureCode is too small in the photo' };
        if (glareShare(data, LOCATE_PX, found.box) > MAX_GLARE_SHARE) {
          return { kind: 'retake', hint: 'Glare on the label — tilt it away from the light' };
        }
        const photo = await encode(picture, cropAround(found.box, region, width, height), sentScale(cellPx), 0.92);
        if (photo) return { kind: 'photo', photo, colour: true };
      }
    }

    if (options.otherwise === 'whole' && source instanceof Blob) return { kind: 'photo', photo: source, colour: false };
    // A video frame is already the square under the frame; a still is cut to it.
    const plain = options.otherwise === 'whole' ? centralSquare(width, height) : options.otherwise(width, height);
    const photo = await encode(picture, plain, Math.min(1, MAX_PLAIN_SIDE / plain.side), 0.95);
    return photo ? { kind: 'photo', photo, colour: false } : { kind: 'retake', hint: "This phone couldn't save the photo — try again" };
  } finally {
    if (!(picture instanceof HTMLCanvasElement)) picture.close();
  }
}
