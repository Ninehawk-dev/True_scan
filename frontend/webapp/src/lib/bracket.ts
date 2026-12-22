/**
 * Before the photo is taken, the scanner tries the label under the other light (torch on or off) and,
 * on the video-frame path, at another zoom, judging each on the live video, and keeps whichever shows
 * the label best. Then one photo is taken under that setting. Trying on the video is cheap; a camera
 * still takes 0.4-2 s and restarts the camera on Android, so only one is ever taken.
 *
 * Judging uses labelSharpness (detail per grid cell, divided by contrast), so a setting wins only
 * when it shows more real detail: not because the label merely looks bigger or brighter. A change has
 * to win clearly (MIN_GAIN), otherwise the setting the shopper already had is kept.
 */

export interface Reading {
  /** labelSharpness of the grids: higher is sharper. */
  sharpness: number;
  /** Mean brightness of the grids, 0-255. */
  brightness: number;
  /** Share of the grids burnt out by glare. */
  glare: number;
  /** Grid cell size in video px. */
  cellPx: number;
  /** The grids' long side as a share of the frame under the reticle. */
  share: number;
}

export interface BracketCamera {
  /** The label as the camera sees it now (best of a few looks), or null when it is out of view. */
  measure(): Promise<Reading | null>;
  /** Present when the camera has a torch: switches it, true when the camera took the setting. */
  setTorch?: (on: boolean) => Promise<boolean>;
  /** Present when zoom may be tried: sets it, true when the camera took the setting. */
  setZoom?: (zoom: number) => Promise<boolean>;
  wait(ms: number): Promise<void>;
}

export interface BracketStart {
  torch: boolean;
  zoom: number;
  zoomMax?: number;
  zoomMin?: number;
}

export interface BracketResult {
  torch: boolean;
  zoom: number;
  /** Short account for the scan log, e.g. "torch=on(1.31) zoom=1". */
  note: string;
}

/** A different setting must show this much more detail to be chosen. */
export const MIN_GAIN = 1.1;
/** Above this share of glare a reading is not used. */
export const MAX_GLARE = 0.01;
/** Below this brightness the label is too dark to judge well; the torch is then preferred. */
export const DARK = 70;
/** Time for the torch to come on and exposure to follow; checked twice before giving up. */
export const TORCH_SETTLE_MS = 500;
/** The torch counts as working when it changes the label's brightness by this share. */
export const TORCH_EFFECT = 0.05;
/** Time for zoom (and the lens it may switch to) to refocus. */
export const ZOOM_SETTLE_MS = 700;
/** Zoom never takes the grids past this share of the frame: the label must still fit, with room. */
export const MAX_SHARE = 0.75;
/** A zoom step smaller than this is not worth trying. */
const MIN_ZOOM_STEP = 1.3;
/** When zooming in, cells must grow by at least this share of the zoom ratio, or the zoom was ignored. */
const ZOOM_TAKEN = 0.8;

/** Whether reading `b` (a changed setting) is clearly better than `a` (the current one). */
export function better(a: Reading, b: Reading): boolean {
  if (b.glare > MAX_GLARE) return false;
  if (a.glare > MAX_GLARE) return true;
  if (a.brightness < DARK && b.brightness >= DARK) return true;
  if (b.brightness < DARK && a.brightness >= DARK) return false;
  return b.sharpness >= a.sharpness * MIN_GAIN;
}

/** The zoom to try from `start`, or null: out when zoomed in, in (as far as the frame allows) when not. */
export function zoomToTry(start: BracketStart, reading: Reading): number | null {
  const { zoom, zoomMax, zoomMin = 1 } = start;
  if (zoomMax === undefined) return null;
  if (zoom >= 2 && zoomMin < zoom) return zoomMin;
  const room = reading.share > 0 ? MAX_SHARE / reading.share : 1;
  const target = Math.min(zoomMax, zoom * 2, zoom * room);
  return target >= zoom * MIN_ZOOM_STEP ? Math.round(target * 10) / 10 : null;
}

interface TorchTrial {
  /** The torch was switched, so it must be switched back unless the new light wins. */
  switched: boolean;
  /** The label under the other light, when the light visibly changed. */
  reading: Reading | null;
}

async function torchTrial(camera: BracketCamera, start: BracketStart, base: Reading): Promise<TorchTrial> {
  if (!camera.setTorch || !(await camera.setTorch(!start.torch))) return { switched: false, reading: null };
  for (let attempt = 0; attempt < 2; attempt++) {
    await camera.wait(TORCH_SETTLE_MS);
    const reading = await camera.measure();
    if (!reading) return { switched: true, reading: null };
    const change = Math.abs(reading.brightness - base.brightness) / Math.max(base.brightness, 1);
    if (change >= TORCH_EFFECT) return { switched: true, reading };
  }
  return { switched: true, reading: null };
}

/** Tries the other light and another zoom, leaves the camera on the best, and says what it chose. */
export async function runBracket(camera: BracketCamera, start: BracketStart): Promise<BracketResult> {
  const notes: string[] = [];
  let torch = start.torch;
  let zoom = start.zoom;
  let best = await camera.measure();
  if (!best) return { torch, zoom, note: 'bracket=lost' };
  notes.push(`base(${best.sharpness.toFixed(2)},${best.cellPx.toFixed(1)}px)`);

  const trial = await torchTrial(camera, start, best);
  const lit = trial.reading;
  if (lit && better(best, lit)) {
    torch = !start.torch;
    best = lit;
    notes.push(`torch=${torch ? 'on' : 'off'}(${lit.sharpness.toFixed(2)})`);
  } else {
    if (trial.switched && camera.setTorch) {
      // Back to the shopper's own setting (also when the torch did nothing visible). The light has
      // changed twice whatever the trial saw, so exposure needs time to follow before the photo, and
      // the label must be back in view. On 22 Dec every photo taken straight after a trial that saw
      // nothing (no wait here then) came back with no label in it; every one after a wait was read.
      await camera.setTorch(start.torch);
      await camera.wait(TORCH_SETTLE_MS);
      if (!(await camera.measure())) await camera.wait(TORCH_SETTLE_MS);
    }
    notes.push(lit ? `torch=kept(${lit.sharpness.toFixed(2)})` : trial.switched ? 'torch=back' : 'torch=none');
  }

  const target = camera.setZoom ? zoomToTry({ ...start, zoom }, best) : null;
  if (target !== null && camera.setZoom && (await camera.setZoom(target))) {
    await camera.wait(ZOOM_SETTLE_MS);
    const zoomed = await camera.measure();
    const ratio = target / zoom;
    const taken = !zoomed || ratio <= 1 || zoomed.cellPx >= best.cellPx * (1 + (ratio - 1) * ZOOM_TAKEN);
    if (zoomed && taken && zoomed.share <= MAX_SHARE && better(best, zoomed)) {
      zoom = target;
      best = zoomed;
      notes.push(`zoom=${target}(${zoomed.sharpness.toFixed(2)},${zoomed.cellPx.toFixed(1)}px)`);
    } else {
      await camera.setZoom(zoom);
      await camera.wait(ZOOM_SETTLE_MS);
      notes.push(zoomed ? `zoom=kept(${zoomed.sharpness.toFixed(2)})` : 'zoom=lost');
    }
  }
  return { torch, zoom, note: notes.join(' ') };
}
