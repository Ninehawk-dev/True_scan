/**
 * A drawn-from-scratch picture of a seal band, for testing the measurement.
 *
 * There are no printed cartons yet, so this renders the band the way a phone would see it:
 * two faces meeting at a fold, viewed from an arbitrary angle, with a known slip between
 * them. It exists so the geometry can be checked against an answer we know. It proves the
 * maths, not the printing — whether a real crease, real ink and a real re-seal behave this
 * way is a question only printed samples can answer.
 */
import { barColumns, barLean, barSpan, FIDUCIAL_MM, INSET_MM } from './band';

export interface Scene {
  widthMm: number;
  heightMm: number;
  /** Angle the two faces make at the fold, in degrees. 0 is a flat label. */
  foldDeg: number;
  /** How far the far face has slipped along the fold, in mm. 0 is an intact seal. */
  slipMm: number;
  /** Camera swing left/right and up/down, in degrees. */
  yawDeg: number;
  pitchDeg: number;
  /** Camera distance in mm, and focal length in pixels. */
  distanceMm: number;
  focalPx: number;
  width: number;
  height: number;
}

/** A band held about 18 cm from a phone, filling most of the frame: roughly 12 px per mm. */
export const DEFAULT_SCENE: Scene = {
  widthMm: 60, heightMm: 20, foldDeg: 0, slipMm: 0, yawDeg: 0, pitchDeg: 0,
  distanceMm: 180, focalPx: 2200, width: 1280, height: 720,
};

type Vec3 = readonly [number, number, number];
type Point = readonly [number, number];

type Face = 'near' | 'far';

/**
 * Band-local millimetres (u across, v down from the top edge) to a point in space.
 *
 * Which face a point belongs to is passed in rather than read off v, because the two faces
 * meet at v = height/2 and the far one is displaced there: a point on the fold has two
 * positions, one per face, and that difference is the whole measurement.
 */
function toSpace(u: number, v: number, scene: Scene, face: Face): Vec3 {
  const half = scene.heightMm / 2;
  if (face === 'near') return [u - scene.widthMm / 2, half - v, 0];
  // The far face is hinged on the fold line, and a broken seal slides it along that line.
  const drop = v - half;
  const phi = (scene.foldDeg * Math.PI) / 180;
  return [u - scene.widthMm / 2 + scene.slipMm, -drop * Math.cos(phi), -drop * Math.sin(phi)];
}

function project(p: Vec3, scene: Scene, f = 1): Point {
  const yaw = (scene.yawDeg * Math.PI) / 180;
  const pitch = (scene.pitchDeg * Math.PI) / 180;
  const [x0, y0, z0] = p;
  // Swing the band rather than the camera: the same picture, less bookkeeping.
  const x1 = x0 * Math.cos(yaw) + z0 * Math.sin(yaw);
  const z1 = -x0 * Math.sin(yaw) + z0 * Math.cos(yaw);
  const y2 = y0 * Math.cos(pitch) - z1 * Math.sin(pitch);
  const z2 = y0 * Math.sin(pitch) + z1 * Math.cos(pitch);
  const depth = scene.distanceMm - z2;
  const k = (scene.focalPx * f) / depth;
  return [(scene.width * f) / 2 + x1 * k, (scene.height * f) / 2 - y2 * k];
}

/** Fill a convex polygon, no antialiasing — the measurement must not lean on soft edges. */
function fill(pixels: Uint8ClampedArray, w: number, h: number, poly: Point[], value: number): void {
  let top = Infinity;
  let bottom = -Infinity;
  for (const [, y] of poly) {
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  for (let y = Math.max(0, Math.floor(top)); y <= Math.min(h - 1, Math.ceil(bottom)); y += 1) {
    const cy = y + 0.5;
    const crossings: number[] = [];
    for (let i = 0; i < poly.length; i += 1) {
      const a = poly[i] as Point;
      const b = poly[(i + 1) % poly.length] as Point;
      if ((a[1] <= cy && b[1] > cy) || (b[1] <= cy && a[1] > cy)) {
        crossings.push(a[0] + ((cy - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    }
    crossings.sort((m, n) => m - n);
    for (let i = 0; i + 1 < crossings.length; i += 2) {
      const from = Math.max(0, Math.ceil((crossings[i] as number) - 0.5));
      const to = Math.min(w - 1, Math.floor((crossings[i + 1] as number) - 0.5));
      for (let x = from; x <= to; x += 1) pixels[y * w + x] = value;
    }
  }
}

const INK = 20;
const PAPER = 235;
const GROUND = 150;

/**
 * Average a frame drawn larger back down to size.
 *
 * A camera never gives a hard edge: a bar's boundary falls part way across a sensor pixel and
 * that pixel comes back part grey. Drawing hard pixels and testing against them flatters any
 * measurement that works to whole pixels, and penalises one that reads between them — which
 * is the opposite of what a real frame does. So the frame is drawn large and averaged down.
 */
export function downsample(src: Uint8ClampedArray, w: number, h: number, factor: number): Uint8ClampedArray {
  const outW = Math.floor(w / factor);
  const outH = Math.floor(h / factor);
  const out = new Uint8ClampedArray(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    for (let x = 0; x < outW; x += 1) {
      let total = 0;
      for (let dy = 0; dy < factor; dy += 1) {
        for (let dx = 0; dx < factor; dx += 1) total += src[(y * factor + dy) * w + x * factor + dx] as number;
      }
      out[y * outW + x] = total / (factor * factor);
    }
  }
  return out;
}

/** How much larger the frame is drawn before being averaged down. */
export const SUPERSAMPLE = 3;

/** One grey frame: the band on its label, as a camera would see it. */
export function render(partial: Partial<Scene> = {}): { pixels: Uint8ClampedArray; scene: Scene } {
  const scene = { ...DEFAULT_SCENE, ...partial };
  const f = SUPERSAMPLE;
  const { widthMm, heightMm } = scene;
  const w = scene.width * f;
  const h = scene.height * f;
  const pixels = new Uint8ClampedArray(w * h).fill(GROUND);
  const half = heightMm / 2;
  const at = (u: number, v: number, face: Face = v <= half ? 'near' : 'far') =>
    project(toSpace(u, v, scene, face), scene, f);
  const quad = (u0: number, v0: number, u1: number, v1: number, value: number, face?: Face) =>
    fill(pixels, w, h, [at(u0, v0, face), at(u1, v0, face), at(u1, v1, face), at(u0, v1, face)], value);

  // The band's paper, drawn per face so the fold edge is sharp.
  quad(0, 0, widthMm, half, PAPER, 'near');
  quad(0, half, widthMm, heightMm, PAPER, 'far');

  const { top, bottom } = barSpan(heightMm);
  for (const bar of barColumns(widthMm)) {
    const lean = barLean(bar.slant, heightMm);
    // The bar leans across its length, so each face gets its own slice of the parallelogram.
    const offset = (v: number) => lean * ((bottom - v) / (bottom - top));
    for (const [v0, v1, face] of [[top, half, 'near'], [half, bottom, 'far']] as const) {
      const a = offset(v0);
      const b = offset(v1);
      fill(pixels, w, h, [at(bar.x + a, v0, face), at(bar.x + bar.width + a, v0, face),
                          at(bar.x + bar.width + b, v1, face), at(bar.x + b, v1, face)], INK);
    }
  }

  // The four anchors: nested squares, two per face.
  for (const fx of [INSET_MM, widthMm - FIDUCIAL_MM - INSET_MM]) {
    for (const fy of [INSET_MM, heightMm - FIDUCIAL_MM - INSET_MM]) {
      quad(fx, fy, fx + FIDUCIAL_MM, fy + FIDUCIAL_MM, INK);
      quad(fx + FIDUCIAL_MM / 6, fy + FIDUCIAL_MM / 6,
           fx + (FIDUCIAL_MM * 5) / 6, fy + (FIDUCIAL_MM * 5) / 6, PAPER);
      quad(fx + FIDUCIAL_MM / 3, fy + FIDUCIAL_MM / 3,
           fx + (FIDUCIAL_MM * 2) / 3, fy + (FIDUCIAL_MM * 2) / 3, INK);
    }
  }
  return { pixels: downsample(pixels, w, h, f), scene };
}

/** Where a band-local point lands in the rendered frame — the answer the test checks against. */
export function truth(u: number, v: number, scene: Scene, face: Face = v <= scene.heightMm / 2 ? 'near' : 'far'): Point {
  return project(toSpace(u, v, scene, face), scene);
}
