import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react';
import { errorText } from '../lib/api';
import {
  MAX_JOINED_QR_MM, MIN_QR_MM, type ArtworkConfig, type ArtworkPage, type LabelFormat, type PatternSize, type Placement, type QrLink, type QrSide,
  type QrSpec, type Rotation, type SeamBand,
} from '../lib/types';
import { useUnsaved } from '../lib/unsaved';
import ConfirmDialog from './ConfirmDialog';
import { Chip } from './ui';

/** The SecureCode block is 762 units square for a 504-unit pattern (engine layout). */
export const BLOCK_PER_PATTERN = 762 / 504;

export function footprintMm(size: number, whiteBacking: boolean, quietMm = 1): number {
  return size * BLOCK_PER_PATTERN + (whiteBacking ? 2 * quietMm : 0);
}

/** Mirrors seam_band.py: the bars take the width they are given, minus a small margin. */
const BAND_MARGIN_MM = 0.8;
const BAND_FIDUCIAL_MM = 2.4;
const BAND_INSET_MM = 1.3;
const BAND_GUTTER_MM = 0.9;
const BAND_DEAD_MM = 2.0;
/** [width, gap] in mm, frozen once — the same sequence seam_band.py draws. */
const BAND_BARS: Array<[number, number]> = [
  [0.5, 1.25], [0.32, 1.0], [0.62, 1.45], [0.38, 1.1], [0.55, 1.3],
  [0.3, 1.55], [0.66, 1.05], [0.42, 1.4], [0.52, 1.15], [0.34, 1.5],
  [0.6, 1.08], [0.44, 1.35], [0.36, 1.52], [0.58, 1.18], [0.48, 1.42],
];

/** Where the bars fall, as fractions of the width — so the preview draws what will print. */
export function bandBars(widthMm: number): Array<{ x: number; w: number }> {
  const out: Array<{ x: number; w: number }> = [];
  const limit = widthMm - BAND_MARGIN_MM;
  let x = BAND_MARGIN_MM;
  for (let i = 0; x < limit && i < 400; i += 1) {
    // The engine breaks when the bar itself won't fit, not the bar plus its gap.
    const [w, gap] = BAND_BARS[i % BAND_BARS.length] as [number, number];
    if (x + w > limit) break;
    out.push({ x, w });
    x += w + gap;
  }
  return out;
}

export function bandBarCount(widthMm: number): number {
  return bandBars(widthMm).length;
}

/** Clear space the fiducial rows take at the top and bottom, before the bars start. */
const BAND_BAR_EDGE_MM = BAND_INSET_MM + BAND_FIDUCIAL_MM + BAND_GUTTER_MM;
/** Both faces need room for the fiducials, the crease allowance and a readable bar. */
export const BAND_MIN_HEIGHT_MM = 2 * (BAND_INSET_MM + BAND_FIDUCIAL_MM + BAND_GUTTER_MM + BAND_DEAD_MM + 3);

// Rounded away from the edge, so a default can never spill over it.
const floor05 = (v: number) => Math.floor(v * 2) / 2;
const ceil05 = (v: number) => Math.ceil(v * 2) / 2;

/**
 * A band that starts inside the label whatever the label's size: the full width, because
 * the opening can be anywhere along it, and a third of the height across the middle — but
 * never less than the crease allowance needs, unless the label itself is shorter than that.
 *
 * It runs the full width, so it can only dodge the SecureCode by moving up or down. Given
 * the code's placement it tries the middle, then under the code, then over it, so ticking
 * the box lands somewhere printable instead of handing back an error.
 */
export function defaultBand(page: ArtworkPage, placement?: Placement, quietMm = 1): SeamBand {
  const width_mm = floor05(page.width_mm);
  const height_mm = Math.min(floor05(page.height_mm), Math.max(ceil05(BAND_MIN_HEIGHT_MM), floor05(page.height_mm / 3)));
  const middle = Math.max(0, floor05((page.height_mm - height_mm) / 2));
  if (!placement) return { x_mm: 0, y_mm: middle, width_mm, height_mm };

  const block = footprintMm(placement.size_mm, placement.white_backing, quietMm);
  const clear = (y: number) => y >= 0 && y + height_mm <= page.height_mm + 1e-6 &&
    (y + height_mm <= placement.y_mm + 1e-6 || y >= placement.y_mm + block - 1e-6);
  const y_mm = [middle, ceil05(placement.y_mm + block), floor05(placement.y_mm - height_mm)].find(clear) ?? middle;
  return { x_mm: 0, y_mm, width_mm, height_mm };
}

export function bandProblem(band: SeamBand, page: ArtworkPage): string | null {
  if (![band.x_mm, band.y_mm, band.width_mm, band.height_mm].every(Number.isFinite)) {
    return 'The seal band needs a position and a size in mm.';
  }
  if (band.x_mm < 0 || band.y_mm < 0) return 'The seal band must be at least 0 mm from the top-left edge.';
  if (band.x_mm + band.width_mm > page.width_mm + 1e-6 || band.y_mm + band.height_mm > page.height_mm + 1e-6) {
    return `The seal band runs off the page. Keep it within ${page.width_mm} × ${page.height_mm} mm.`;
  }
  if (bandBarCount(band.width_mm) < 4) return 'The seal band is too narrow. Make it wider.';
  if (band.height_mm < BAND_MIN_HEIGHT_MM) {
    return 'The seal band is too short. Make it longer across the fold.';
  }
  return null;
}

export function placementProblem(p: Placement, pages: ArtworkPage[], quietMm = 1): string | null {
  const page = pages[p.page];
  if (!page) return 'Choose a page that exists in the artwork.';
  if (!Number.isFinite(p.x_mm) || !Number.isFinite(p.y_mm) || p.x_mm < 0 || p.y_mm < 0) {
    return 'Position must be at least 0 mm from the top-left edge.';
  }
  const size = footprintMm(p.size_mm, p.white_backing, quietMm);
  if (p.x_mm + size > page.width_mm + 1e-6 || p.y_mm + size > page.height_mm + 1e-6) {
    return `The SecureCode (${size.toFixed(1)} mm square) runs off the page. Keep it within ${page.width_mm} × ${page.height_mm} mm.`;
  }
  if (p.seam) {
    const band = bandProblem(p.seam, page);
    if (band) return band;
    // Printed over each other, neither reads: the bars break up the code's quiet zone, and
    // the code hides the bars the seal check measures.
    if (p.x_mm < p.seam.x_mm + p.seam.width_mm && p.seam.x_mm < p.x_mm + size &&
        p.y_mm < p.seam.y_mm + p.seam.height_mm && p.seam.y_mm < p.y_mm + size) {
      return 'The SecureCode sits on top of the seal band. Move one of them so they print clear of each other.';
    }
  }
  return p.qr ? qrProblem(p.qr, p, page, quietMm) : null;
}

// Boxes that only touch along an edge don't overlap: a joined QR touches the code (artwork._overlap).
const TOUCH_MM = 2e-3;
const overlaps = (ax: number, ay: number, aw: number, ah: number, bx: number, by: number, bw: number, bh: number) =>
  ax < bx + bw - TOUCH_MM && bx < ax + aw - TOUCH_MM && ay < by + bh - TOUCH_MM && by < ay + ah - TOUCH_MM;

export const QR_SIDES: QrSide[] = ['left', 'right', 'above', 'below'];
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Mirrors artwork.joined_qr: a QR that makes one mark with the SecureCode. Its white square touches
 * the code's footprint on that side and is centred on it. The server works the same numbers out
 * again when it saves and prints, so these are for the preview.
 */
export function joinedQr(p: Placement, side: QrSide, quietMm = 1): QrSpec {
  const foot = footprintMm(p.size_mm, p.white_backing, quietMm);
  const size = Math.max(MIN_QR_MM, Math.min(p.size_mm * BLOCK_PER_PATTERN, MAX_JOINED_QR_MM));
  const gap = p.white_backing ? 0 : quietMm;
  const centred = (foot - size) / 2;
  const at: Record<QrSide, [number, number]> = {
    left: [p.x_mm - gap - size, p.y_mm + centred],
    right: [p.x_mm + foot + gap, p.y_mm + centred],
    above: [p.x_mm + centred, p.y_mm - gap - size],
    below: [p.x_mm + centred, p.y_mm + foot + gap],
  };
  return { joined: side, x_mm: round3(at[side][0]), y_mm: round3(at[side][1]), size_mm: round3(size) };
}

/** Engine layout, in units of a 504-unit pattern: the white beside each grid, and where the pattern starts. */
const GRID_QUIET = 34 / 504;
const PATTERN_TOP = 258 / 504;
/** The corner QR's ink is 4.5 mm beside a 7.5 mm pattern: 21 modules, with one module of white round them. */
const CORNER_MODULE = 4.5 / 7.5 / 21;

/**
 * Mirrors artwork.corner_qr: the small QR in the empty corner between a colour label's two grids. It is
 * part of the mark, so it turns with the code, and it reaches a little past the code's own square.
 */
export function cornerQr(p: Placement, quietMm = 1): QrSpec {
  const module = p.size_mm * CORNER_MODULE;
  const size = 23 * module;
  const block = p.size_mm * BLOCK_PER_PATTERN;
  let dx = p.size_mm * (1 + GRID_QUIET) - module + size / 2 - block / 2;
  let dy = p.size_mm * (PATTERN_TOP - GRID_QUIET) + module - size / 2 - block / 2;
  for (let turn = 0; turn < p.rotation; turn += 90) [dx, dy] = [-dy, dx];
  const half = footprintMm(p.size_mm, p.white_backing, quietMm) / 2 - size / 2;
  return { joined: 'corner', link: 'common', x_mm: round3(p.x_mm + half + dx), y_mm: round3(p.y_mm + half + dy), size_mm: round3(size) };
}

/** The QR a run starts with: a colour label carries the small one in its corner, a classic label never does. */
export function withQrFor(format: LabelFormat, p: Placement, page: ArtworkPage, quietMm = 1): Placement {
  if (format === 'NH-C1') return p.qr?.joined === 'corner' ? p : { ...p, qr: cornerQr(p, quietMm) };
  return p.qr?.joined === 'corner' ? { ...p, qr: defaultQr(page, p, quietMm) } : p;
}

/** The whole mark (code and joined QR) as width × height in mm, for the note under the switch. */
export function markSizeMm(p: Placement, qr: QrSpec, quietMm = 1): [number, number] {
  const foot = footprintMm(p.size_mm, p.white_backing, quietMm);
  if (qr.joined === 'corner') {
    const at = cornerQr({ ...p, x_mm: 0, y_mm: 0, rotation: 0 }, quietMm);
    return [foot - at.y_mm, foot - at.y_mm];
  }
  const gap = p.white_backing ? 0 : quietMm;
  const long = foot + gap + qr.size_mm;
  const short = Math.max(foot, qr.size_mm);
  return qr.joined === 'above' || qr.joined === 'below' ? [short, long] : [long, short];
}

/** A placement whose joined QR follows the code: called after every change to the draft. */
export function withJoinedQr(p: Placement, quietMm = 1): Placement {
  if (!p.qr?.joined) return p;
  return { ...p, qr: { ...p.qr, ...(p.qr.joined === 'corner' ? cornerQr(p, quietMm) : joinedQr(p, p.qr.joined, quietMm)) } };
}

/** A new QR opens the scanner: one plain link, the same on every label. */
export const DEFAULT_QR_LINK: QrLink = 'common';

/** Mirrors the engine's QR checks (artwork.py): size, on the page, clear of the code and the band. */
export function qrProblem(qr: QrSpec, p: Placement, page: ArtworkPage, quietMm = 1): string | null {
  if (![qr.x_mm, qr.y_mm, qr.size_mm].every(Number.isFinite)) return 'The QR code needs a position and a size in mm.';
  const corner = qr.joined === 'corner';
  if (qr.size_mm < MIN_QR_MM && !corner) return `The QR code must be at least ${MIN_QR_MM} mm: smaller ones don't scan reliably once printed.`;
  if (qr.x_mm < 0 || qr.y_mm < 0 || qr.x_mm + qr.size_mm > page.width_mm + 1e-6 || qr.y_mm + qr.size_mm > page.height_mm + 1e-6) {
    if (corner) {
      return `The small QR in the SecureCode's corner reaches just past the code and runs off the page. Move the SecureCode away from the edge (the page is ${page.width_mm} × ${page.height_mm} mm).`;
    }
    if (qr.joined) {
      return `The QR code joined on that side runs off the page. Move the SecureCode, or join the QR on another side (the page is ${page.width_mm} × ${page.height_mm} mm).`;
    }
    return `The QR code runs off the page. Keep it within ${page.width_mm} × ${page.height_mm} mm.`;
  }
  const block = footprintMm(p.size_mm, p.white_backing, quietMm);
  if (!corner && overlaps(qr.x_mm, qr.y_mm, qr.size_mm, qr.size_mm, p.x_mm, p.y_mm, block, block)) {
    return 'The QR code would print on top of the SecureCode. Move one of them apart.';
  }
  const band = p.seam;
  if (band && overlaps(qr.x_mm, qr.y_mm, qr.size_mm, qr.size_mm, band.x_mm, band.y_mm, band.width_mm, band.height_mm)) {
    return 'The QR code would print on top of the seal band. Move one of them apart.';
  }
  return null;
}

/** A QR a little over the minimum, in the first spot that is on the page and clear of the code and the band. */
export function defaultQr(page: ArtworkPage, p: Placement, quietMm = 1): QrSpec {
  const size_mm = MIN_QR_MM + 2;
  const block = footprintMm(p.size_mm, p.white_backing, quietMm);
  const xs = [p.x_mm + block, p.x_mm - size_mm, 0, page.width_mm - size_mm];
  const ys = [p.y_mm, 0, page.height_mm - size_mm, p.y_mm + block, p.y_mm - size_mm];
  for (const y of ys) {
    for (const x of xs) {
      const candidate = { x_mm: floor05(Math.max(0, x)), y_mm: floor05(Math.max(0, y)), size_mm };
      if (!qrProblem(candidate, p, page, quietMm)) return candidate;
    }
  }
  return { x_mm: 0, y_mm: 0, size_mm };
}

/** A QR joined to the code on the first side where it fits (left first), or null when no side has room. */
export function defaultJoinedQr(page: ArtworkPage, p: Placement, quietMm = 1): QrSpec | null {
  for (const side of QR_SIDES) {
    const candidate = joinedQr(p, side, quietMm);
    if (!qrProblem(candidate, p, page, quietMm)) return candidate;
  }
  return null;
}

const round05 = (v: number) => Math.round(v * 2) / 2;
const clamp = (v: number, lo: number, hi: number) => Math.round(Math.min(Math.max(v, lo), Math.max(lo, hi)) * 100) / 100;
// Placements saved before the white margin existed don't carry the flag; the engine treats them as on.
const normal = (p: Placement): Placement => ({ ...p, white_backing: (p as Partial<Placement>).white_backing ?? true });
const sameBand = (a?: SeamBand | null, b?: SeamBand | null) =>
  (!a && !b) || Boolean(a && b && a.x_mm === b.x_mm && a.y_mm === b.y_mm && a.width_mm === b.width_mm && a.height_mm === b.height_mm);
// A joined QR is the same when it is joined on the same side: its numbers follow from the code.
const sameQr = (a?: QrSpec | null, b?: QrSpec | null) =>
  (!a && !b) || Boolean(a && b && (a.joined ?? null) === (b.joined ?? null) && (a.link ?? 'label') === (b.link ?? 'label') &&
    (a.joined || (a.x_mm === b.x_mm && a.y_mm === b.y_mm && a.size_mm === b.size_mm)));
const same = (a: Placement, b: Placement) =>
  a.page === b.page && a.x_mm === b.x_mm && a.y_mm === b.y_mm && a.size_mm === b.size_mm && a.rotation === b.rotation &&
  a.white_backing === b.white_backing && sameBand(a.seam, b.seam) && sameQr(a.qr, b.qr);

export interface ArtworkAdapter {
  loadPdf(): Promise<ArrayBuffer>;
  save(placement: Placement): Promise<ArtworkConfig>;
  replace(file: File): Promise<ArtworkConfig>;
  proof(): Promise<unknown>;
}

export interface PreviewProps {
  loadPdf(): Promise<ArrayBuffer>;
  fileVersion: string;
  page: ArtworkPage;
  placement: Placement;
  quietMm: number;
  onMove(x: number, y: number): void;
  /** Absent when the artwork carries no seal band, which is the default. */
  onBand?(band: SeamBand): void;
}

export function PagePreview({ loadPdf, fileVersion, page, placement, quietMm, onMove, onBand }: PreviewProps) {
  const bandDrag = useRef<{ clientX: number; clientY: number; band: SeamBand; resize: boolean } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const loadRef = useRef(loadPdf);
  loadRef.current = loadPdf;
  const [width, setWidth] = useState(560);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [failure, setFailure] = useState<string | null>(null);
  const drag = useRef<{ clientX: number; clientY: number; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.max(200, el.clientWidth));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | null = null;
    setStatus('loading');
    setDoc(null);
    (async () => {
      try {
        let bytes: ArrayBuffer;
        try {
          bytes = await loadRef.current();
        } catch (err) {
          if (!cancelled) {
            setFailure(errorText(err));
            setStatus('failed');
          }
          return;
        }
        const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
        if (cancelled) return;
        pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
        loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes) });
        const loaded = await loadingTask.promise;
        if (cancelled) return;
        setDoc(loaded);
      } catch {
        if (!cancelled) {
          setFailure("This browser couldn't draw the PDF preview. Placement still works: download a proof to check it.");
          setStatus('failed');
        }
      }
    })();
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [fileVersion]);

  const pageIndex = placement.page;
  const viewW = page.view_width_mm ?? page.width_mm;
  const viewH = page.view_height_mm ?? page.height_mm;
  const trimL = page.trim_left_mm ?? 0;
  const trimT = page.trim_top_mm ?? 0;
  let px = Math.min(width, 760) / viewW;
  if (viewH * px > 620) px = 620 / viewH;
  const cssW = viewW * px;
  const cssH = viewH * px;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!doc || !canvas) return;
    let task: RenderTask | null = null;
    let cancelled = false;
    (async () => {
      try {
        const pdfPage = await doc.getPage(pageIndex + 1);
        if (cancelled) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = pdfPage.getViewport({ scale: (cssW * dpr) / base.width });
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        task = pdfPage.render({ canvas, viewport });
        await task.promise;
        if (!cancelled) setStatus('ready');
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
          setFailure("This browser couldn't draw the PDF preview. Placement still works: download a proof to check it.");
          setStatus('failed');
        }
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [doc, pageIndex, cssW]);

  const footprint = footprintMm(placement.size_mm, placement.white_backing, quietMm);
  const maxX = page.width_mm - footprint;
  const maxY = page.height_mm - footprint;
  const x = Number.isFinite(placement.x_mm) ? placement.x_mm : 0;
  const y = Number.isFinite(placement.y_mm) ? placement.y_mm : 0;
  const inset = placement.white_backing ? (quietMm / footprint) * 100 : 0;

  function pointerDown(e: PointerEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { clientX: e.clientX, clientY: e.clientY, x, y };
  }
  function pointerMove(e: PointerEvent<HTMLDivElement>) {
    const start = drag.current;
    if (!start) return;
    onMove(clamp(round05(start.x + (e.clientX - start.clientX) / px), 0, maxX), clamp(round05(start.y + (e.clientY - start.clientY) / px), 0, maxY));
  }
  function keyDown(e: KeyboardEvent<HTMLDivElement>) {
    const step = e.shiftKey ? 5 : 0.5;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    onMove(clamp(round05(x + move[0]), 0, maxX), clamp(round05(y + move[1]), 0, maxY));
  }
  // The band moves and resizes; the SecureCode only moves, because its size must stay exact.
  const band = placement.seam ?? null;
  function bandDown(e: PointerEvent<HTMLElement>, resize: boolean) {
    if (!band) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    bandDrag.current = { clientX: e.clientX, clientY: e.clientY, band, resize };
  }
  function bandMove(e: PointerEvent<HTMLElement>) {
    const start = bandDrag.current;
    if (!start || !onBand) return;
    const dx = (e.clientX - start.clientX) / px;
    const dy = (e.clientY - start.clientY) / px;
    if (start.resize) {
      onBand({
        ...start.band,
        width_mm: clamp(round05(start.band.width_mm + dx), 6, page.width_mm - start.band.x_mm),
        height_mm: clamp(round05(start.band.height_mm + dy), 10, page.height_mm - start.band.y_mm),
      });
    } else {
      onBand({
        ...start.band,
        x_mm: clamp(round05(start.band.x_mm + dx), 0, page.width_mm - start.band.width_mm),
        y_mm: clamp(round05(start.band.y_mm + dy), 0, page.height_mm - start.band.height_mm),
      });
    }
  }
  function bandKey(e: KeyboardEvent<HTMLDivElement>) {
    if (!band || !onBand) return;
    const step = e.shiftKey ? 5 : 0.5;
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
    };
    const move = moves[e.key];
    if (!move) return;
    e.preventDefault();
    onBand({
      ...band,
      x_mm: clamp(round05(band.x_mm + move[0]), 0, page.width_mm - band.width_mm),
      y_mm: clamp(round05(band.y_mm + move[1]), 0, page.height_mm - band.height_mm),
    });
  }

  function pageClick(e: MouseEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mmX = (e.clientX - rect.left) / px - trimL - footprint / 2;
    const mmY = (e.clientY - rect.top) / px - trimT - footprint / 2;
    onMove(clamp(round05(mmX), 0, maxX), clamp(round05(mmY), 0, maxY));
  }

  return (
    <div ref={wrapRef}>
      <div className="art-page" style={{ width: cssW, height: cssH }} onClick={pageClick}>
        <canvas ref={canvasRef} aria-hidden="true" />
        {status !== 'ready' ? (
          <div className="art-fallback">
            {status === 'loading' ? 'Rendering your artwork…' : failure ?? 'Preview unavailable.'}
          </div>
        ) : null}
        <div className="art-trim" style={{ left: trimL * px, top: trimT * px, width: page.width_mm * px, height: page.height_mm * px }} />
        {band ? (
          <div
            className="art-band"
            style={{ left: (trimL + band.x_mm) * px, top: (trimT + band.y_mm) * px, width: band.width_mm * px, height: band.height_mm * px }}
            tabIndex={0}
            role="group"
            aria-roledescription="movable seal band"
            aria-label={`Seal band, ${band.width_mm} × ${band.height_mm} mm at ${band.x_mm} mm from the left and ${band.y_mm} mm from the top. Arrow keys move it by 0.5 mm, with Shift by 5 mm.`}
            onPointerDown={(e) => bandDown(e, false)}
            onPointerMove={bandMove}
            onPointerUp={() => (bandDrag.current = null)}
            onPointerCancel={() => (bandDrag.current = null)}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={bandKey}
          >
            {/* The bars where they will actually print, so the preview can be trusted. */}
            {bandBars(band.width_mm).map((bar) => (
              <i
                key={bar.x}
                className="bar"
                style={{
                  left: `${(bar.x / band.width_mm) * 100}%`,
                  width: `${(bar.w / band.width_mm) * 100}%`,
                  top: `${(BAND_BAR_EDGE_MM / band.height_mm) * 100}%`,
                  bottom: `${(BAND_BAR_EDGE_MM / band.height_mm) * 100}%`,
                }}
              />
            ))}
            {/* Two anchors per face, so no single fit spans the fold. */}
            {([[true, true], [false, true], [true, false], [false, false]] as Array<[boolean, boolean]>).map(([left, top]) => (
              <i
                key={`${left}${top}`}
                className="fid"
                style={{
                  [left ? 'left' : 'right']: `${(BAND_INSET_MM / band.width_mm) * 100}%`,
                  [top ? 'top' : 'bottom']: `${(BAND_INSET_MM / band.height_mm) * 100}%`,
                  width: `${(BAND_FIDUCIAL_MM / band.width_mm) * 100}%`,
                  height: `${(BAND_FIDUCIAL_MM / band.height_mm) * 100}%`,
                }}
              />
            ))}
            {/* Where the pack must open. The check finds the fold from the bars, so this is
                a guide for lining the band up, not a position it depends on. */}
            <i className="fold" />
            <span className="handle" onPointerDown={(e) => bandDown(e, true)} onPointerMove={bandMove} onPointerUp={() => (bandDrag.current = null)} />
          </div>
        ) : null}
        {placement.qr ? (
          <div
            className="art-qr"
            role="img"
            aria-label={`QR code, ${placement.qr.size_mm} mm, at ${placement.qr.x_mm} mm from the left and ${placement.qr.y_mm} mm from the top`}
            style={{
              left: (trimL + placement.qr.x_mm) * px,
              top: (trimT + placement.qr.y_mm) * px,
              width: placement.qr.size_mm * px,
              height: placement.qr.size_mm * px,
              // The corner QR sits on the code's own white, so it is drawn over it.
              zIndex: placement.qr.joined === 'corner' ? 1 : undefined,
            }}
          >
            <span>QR</span>
          </div>
        ) : null}
        <div
          className={`art-code${placement.white_backing ? ' backing' : ''}`}
          style={{ left: (trimL + x) * px, top: (trimT + y) * px, width: footprint * px, height: footprint * px }}
          tabIndex={0}
          role="group"
          aria-roledescription="movable SecureCode"
          aria-label={`SecureCode at ${x} mm from the left and ${y} mm from the top of the trim. Arrow keys move it by 0.5 mm, with Shift by 5 mm.`}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={() => (drag.current = null)}
          onPointerCancel={() => (drag.current = null)}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={keyDown}
        >
          <div className="glyph" style={{ inset: `${inset}%`, transform: `rotate(${placement.rotation}deg)` }}>
            <i style={{ left: 0, top: 0, width: '66.14%', height: '29.4%' }} />
            <i className="pattern" style={{ left: 0, top: '33.86%', width: '66.14%', height: '66.14%' }} />
            <i style={{ left: '70.6%', top: '33.86%', width: '29.4%', height: '66.14%' }} />
          </div>
        </div>
      </div>
      <p className="small muted" style={{ marginTop: 8, textAlign: 'center' }}>
        Page {pageIndex + 1} · {page.trim_box ? 'trim' : 'page'} {page.width_mm} × {page.height_mm} mm, dashed · drag the
        code, click to place it, or use the fields{band ? ' · drag the band, or its corner to resize' : ''}
      </p>
    </div>
  );
}

interface EditorProps {
  config: ArtworkConfig;
  adapter: ArtworkAdapter;
  onChange(config: ArtworkConfig): void;
  /** What is changed here: the brand's artwork, or the copy of it that one print job prints from. */
  scope?: 'artwork' | 'job';
  /** Hears whether the code was moved and not saved yet. */
  onDirty?(dirty: boolean): void;
  children?: ReactNode;
}

export default function ArtworkEditor({ config, adapter, onChange, scope = 'artwork', onDirty, children }: EditorProps) {
  const quiet = config.quiet_mm ?? 1;
  const [draft, setDraft] = useState<Placement>(() => normal(config.placement));
  const [busy, setBusy] = useState<null | 'save' | 'proof' | 'replace'>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const [replacing, setReplacing] = useState<File | null>(null);

  // Loading the page's data again must not undo a move that isn't saved: only other saved numbers do.
  const saved = JSON.stringify(config.placement);
  const shown = useRef(saved);
  useEffect(() => {
    // Not when the editor opens: it starts with these numbers, and a change made at that moment would be lost.
    if (shown.current === saved) return;
    shown.current = saved;
    setDraft(normal(JSON.parse(saved) as Placement));
  }, [saved]);

  const page = config.pages[draft.page] ?? config.pages[0];
  const problem = placementProblem(draft, config.pages, quiet);
  const dirty = !same(draft, normal(config.placement));
  useUnsaved(dirty);
  const tellDirty = useRef(onDirty);
  tellDirty.current = onDirty;
  useEffect(() => {
    tellDirty.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => tellDirty.current?.(false), []);
  const forJob = scope === 'job' ? ' for this job' : '';
  const set = (changes: Partial<Placement>) => {
    setNotice(null);
    setDraft((d) => withJoinedQr({ ...d, ...changes }, quiet));
  };
  const seam = draft.seam ?? null;
  const setBand = (changes: Partial<SeamBand>) => seam && set({ seam: { ...seam, ...changes } });
  const qr = draft.qr ?? null;
  const setQr = (changes: Partial<QrSpec>) => qr && set({ qr: { ...qr, ...changes } });

  async function act(kind: 'save' | 'proof' | 'replace', work: () => Promise<string>) {
    setBusy(kind);
    setError(null);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  if (!page) return <p className="notice error">This artwork has no pages.</p>;

  return (
    <div className="grid split">
      <div className="artboard">
        <PagePreview
          loadPdf={adapter.loadPdf}
          fileVersion={config.artwork_url}
          page={page}
          placement={draft}
          quietMm={quiet}
          onMove={(x_mm, y_mm) => set({ x_mm, y_mm })}
          onBand={(seam) => set({ seam })}
        />
      </div>
      <div className="panel grid" style={{ gap: 12 }}>
        <h3>Placement</h3>
        <div className="field">
          <label htmlFor="pl-page">Page</label>
          <select id="pl-page" value={draft.page} onChange={(e) => set({ page: Number(e.target.value) })}>
            {config.pages.map((p, i) => (
              <option key={i} value={i}>
                Page {i + 1} · {p.width_mm} × {p.height_mm} mm
              </option>
            ))}
          </select>
        </div>
        <div className="inline">
          <div className="field">
            <label htmlFor="pl-x">From left edge (mm)</label>
            <input
              id="pl-x"
              className="mono"
              type="number"
              min={0}
              step="any"
              value={Number.isFinite(draft.x_mm) ? draft.x_mm : ''}
              onChange={(e) => set({ x_mm: e.target.valueAsNumber })}
            />
          </div>
          <div className="field">
            <label htmlFor="pl-y">From top edge (mm)</label>
            <input
              id="pl-y"
              className="mono"
              type="number"
              min={0}
              step="any"
              value={Number.isFinite(draft.y_mm) ? draft.y_mm : ''}
              onChange={(e) => set({ y_mm: e.target.valueAsNumber })}
            />
          </div>
        </div>
        <div className="inline">
          <div className="field">
            <label htmlFor="pl-size">SecureCode size</label>
            <select id="pl-size" value={draft.size_mm} onChange={(e) => set({ size_mm: Number(e.target.value) as PatternSize })}>
              {([7.5, 15] as PatternSize[]).map((s) => (
                <option key={s} value={s}>
                  {s} mm{s === 7.5 ? ' (recommended)' : ''} · {footprintMm(s, draft.white_backing, quiet).toFixed(1)} mm block
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="pl-rot">Rotation</label>
            <select id="pl-rot" value={draft.rotation} onChange={(e) => set({ rotation: Number(e.target.value) as Rotation })}>
              {[0, 90, 180, 270].map((r) => (
                <option key={r} value={r}>
                  {r}° clockwise
                </option>
              ))}
            </select>
          </div>
        </div>
        <label className="check" htmlFor="pl-white">
          <input id="pl-white" type="checkbox" checked={draft.white_backing} onChange={(e) => set({ white_backing: e.target.checked })} />
          <span>
            Paper-white margin behind the code ({quiet} mm)
            <br />
            <span className="small muted">Turn off only if your artwork already has a white patch here. Scanners can't read the code on a coloured background.</span>
          </span>
        </label>
        <label className="check" htmlFor="pl-seam">
          <input
            id="pl-seam"
            type="checkbox"
            checked={seam !== null}
            onChange={(e) => set({ seam: e.target.checked ? defaultBand(page, draft, quiet) : null })}
          />
          <span>
            Seal band across the opening
            <br />
            <span className="small muted">
              Optional. One fixed drawing, the same on every label, printed across where the pack opens. It only shows whether
              the pack has been opened; the SecureCode still checks the label.
            </span>
          </span>
        </label>
        {seam ? (
          <div className="grid" style={{ gap: 10 }}>
            <div className="inline">
              <div className="field">
                <label htmlFor="sb-x">Band from left (mm)</label>
                <input id="sb-x" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(seam.x_mm) ? seam.x_mm : ''}
                  onChange={(e) => setBand({ x_mm: e.target.valueAsNumber })} />
              </div>
              <div className="field">
                <label htmlFor="sb-y">Band from top (mm)</label>
                <input id="sb-y" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(seam.y_mm) ? seam.y_mm : ''}
                  onChange={(e) => setBand({ y_mm: e.target.valueAsNumber })} />
              </div>
            </div>
            <div className="inline">
              <div className="field">
                <label htmlFor="sb-w">Band width (mm)</label>
                <input id="sb-w" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(seam.width_mm) ? seam.width_mm : ''}
                  onChange={(e) => setBand({ width_mm: e.target.valueAsNumber })} />
              </div>
              <div className="field">
                <label htmlFor="sb-h">Band height (mm)</label>
                <input id="sb-h" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(seam.height_mm) ? seam.height_mm : ''}
                  onChange={(e) => setBand({ height_mm: e.target.valueAsNumber })} />
              </div>
            </div>
            <div className="actions">
              <button type="button" className="btn" onClick={() => set({ seam: defaultBand(page, draft, quiet) })}>
                Fit clear of the code
              </button>
            </div>
            <p className="small muted">Put the middle of the band exactly on the fold, where the pack opens.</p>
          </div>
        ) : null}
        <label className="check" htmlFor="pl-qr">
          <input
            id="pl-qr"
            type="checkbox"
            checked={qr !== null}
            onChange={(e) =>
              set({
                qr: e.target.checked
                  ? { ...(defaultJoinedQr(page, draft, quiet) ?? defaultQr(page, draft, quiet)), link: DEFAULT_QR_LINK }
                  : null,
              })
            }
          />
          <span>
            QR code for shoppers to scan
            <br />
            <span className="small muted">
              Any phone camera opens it. Keep it at least {MIN_QR_MM} mm square, flat and clear of folds, and print it black on white.
            </span>
          </span>
        </label>
        {qr && qr.joined !== 'corner' ? (
          <div className="field">
            <label htmlFor="qr-link">What the QR opens</label>
            <select id="qr-link" value={qr.link ?? 'label'} onChange={(e) => set({ qr: { ...qr, link: e.target.value as QrLink } })}>
              <option value="common">The TrueScan scanner (the same QR on every label)</option>
              <option value="label">This label's own page (a different QR on every label)</option>
            </select>
            <span className="small muted">
              {(qr.link ?? 'label') === 'common'
                ? 'Opens the scanner. The same QR on every label.'
                : "Opens this label's own page. A different QR on every label."}
            </span>
          </div>
        ) : null}
        {qr ? (
          <label className="check" htmlFor="qr-join">
            <input
              id="qr-join"
              type="checkbox"
              checked={Boolean(qr.joined)}
              onChange={(e) =>
                set({
                  qr: e.target.checked
                    ? { ...(defaultJoinedQr(page, draft, quiet) ?? joinedQr(draft, 'left', quiet)), link: qr.link }
                    : { ...qr, joined: null },
                })
              }
            />
            <span>
              Join the QR to the SecureCode as one mark
              <br />
              <span className="small muted">
                The QR sits against the code and moves with it, so the label shows one mark instead of two. Its size and position are set for you.
              </span>
            </span>
          </label>
        ) : null}
        {qr?.joined ? (
          <div className="grid" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="qr-side">QR on which side of the code</label>
              <select
                id="qr-side"
                value={qr.joined}
                onChange={(e) => set({ qr: { ...joinedQr(draft, e.target.value as QrSide, quiet), link: qr.link } })}
              >
                {/* Chosen while making a print job of colour labels; it can be kept here, not picked. */}
                {qr.joined === 'corner' ? <option value="corner" disabled>In its corner (colour labels)</option> : null}
                {QR_SIDES.map((side) => (
                  <option key={side} value={side}>
                    {side.charAt(0).toUpperCase() + side.slice(1)}
                  </option>
                ))}
              </select>
            </div>
            <p className="small muted">
              QR {qr.size_mm} mm. The whole mark is {markSizeMm(draft, qr, quiet).map((v) => v.toFixed(1)).join(' × ')} mm.
            </p>
          </div>
        ) : null}
        {qr && !qr.joined ? (
          <div className="grid" style={{ gap: 10 }}>
            <div className="inline">
              <div className="field">
                <label htmlFor="qr-x">QR from left (mm)</label>
                <input id="qr-x" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(qr.x_mm) ? qr.x_mm : ''}
                  onChange={(e) => setQr({ x_mm: e.target.valueAsNumber })} />
              </div>
              <div className="field">
                <label htmlFor="qr-y">QR from top (mm)</label>
                <input id="qr-y" className="mono" type="number" min={0} step="any"
                  value={Number.isFinite(qr.y_mm) ? qr.y_mm : ''}
                  onChange={(e) => setQr({ y_mm: e.target.valueAsNumber })} />
              </div>
              <div className="field">
                <label htmlFor="qr-size">QR size (mm)</label>
                <input id="qr-size" className="mono" type="number" min={MIN_QR_MM} step="any"
                  value={Number.isFinite(qr.size_mm) ? qr.size_mm : ''}
                  onChange={(e) => setQr({ size_mm: e.target.valueAsNumber })} />
              </div>
            </div>
            <div className="actions">
              <button type="button" className="btn" onClick={() => set({ qr: { ...defaultQr(page, draft, quiet), link: qr.link } })}>
                Fit clear of the code
              </button>
            </div>
          </div>
        ) : null}
        <div className="list small">
          <div>
            <span>Fits inside the {page.trim_box ? 'trim box' : 'page'}</span>
            {problem ? <Chip tone="bad">No</Chip> : <Chip tone="ok">Yes</Chip>}
          </div>
          <div>
            <span>Artwork colours, size and fonts</span>
            <Chip tone="ok">Untouched</Chip>
          </div>
        </div>
        {problem ? <p className="notice error">{problem}</p> : null}
        {error ? (
          <p className="notice error" role="alert">
            {error}
          </p>
        ) : null}
        {notice ? (
          <p className="notice ok" role="status">
            {notice}
          </p>
        ) : null}
        <div className="actions">
          <button
            type="button"
            className="btn primary"
            disabled={!dirty || Boolean(problem) || busy !== null}
            onClick={() =>
              void act('save', async () => {
                onChange(await adapter.save(draft));
                return scope === 'job' ? 'Placement saved for this job. Files downloaded from now on use it.' : 'Placement saved. New print jobs with this artwork use it.';
              })
            }
          >
            {busy === 'save' ? 'Saving…' : 'Save placement'}
          </button>
          {dirty ? (
            <button type="button" className="btn" onClick={() => setDraft(normal(config.placement))} disabled={busy !== null}>
              Undo changes
            </button>
          ) : null}
        </div>
        <div className="actions">
          <button
            type="button"
            className="btn"
            disabled={busy !== null || dirty}
            onClick={() =>
              void act('proof', async () => {
                await adapter.proof();
                return 'Proof downloaded: your artwork with a sample code where it will print. It is only for checking the position; a sample code never scans as registered.';
              })
            }
          >
            {busy === 'proof' ? 'Building proof…' : 'Download proof PDF'}
          </button>
          <button type="button" className="btn" disabled={busy !== null} onClick={() => fileInput.current?.click()}>
            {busy === 'replace' ? 'Uploading…' : 'Replace artwork PDF'}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) setReplacing(file);
            }}
          />
          {dirty && !problem ? <span className="small muted">Save the placement before you download a proof.</span> : null}
        </div>
        <p className="small muted">
          File: {config.filename} · last change by {config.updated_by}
        </p>
        {children}
      </div>
      {replacing ? (
        <ConfirmDialog
          title={`Replace ${config.filename}${forJob}?`}
          confirmLabel="Replace the PDF"
          busyLabel="Uploading…"
          careful
          onCancel={() => setReplacing(null)}
          onConfirm={() => {
            const file = replacing;
            setReplacing(null);
            void act('replace', async () => {
              onChange(await adapter.replace(file));
              return `Replaced with ${file.name}${forJob}. Check that the code still sits where you want it.`;
            });
          }}
        >
          <p>
            <b>{replacing.name}</b> takes its place{scope === 'job' ? ' for this print job only' : ' for new print jobs. Jobs that already exist keep their own copy'}. Labels can become another size when the page is.
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
