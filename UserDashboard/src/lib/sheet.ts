// Sheet layout maths, mirroring artwork.py so the dashboard can show the grid as it is edited.
// The engine stays the authority: it recomputes and refuses anything that doesn't fit.
import type { ArtworkPage, Placement, Sheet, SheetLayout } from './types';

export const MIN_GUTTER_MM = 10;
export const MIN_MARGIN_MM = 5;
export const MIN_LABEL_MM = 15;

export const PAPERS: Record<string, [number, number]> = {
  A4: [210, 297],
  A3: [297, 420],
  Letter: [215.9, 279.4],
};

export function defaultSheet(): Sheet {
  return {
    enabled: false,
    paper: 'A4',
    orientation: 'portrait',
    margin_mm: 10,
    gutter_mm: MIN_GUTTER_MM,
    columns: null,
    rows: null,
    crop_marks: true,
  };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function sheetLayout(sheet: Sheet, page: ArtworkPage, _placement?: Placement, _quietMm = 1): SheetLayout {
  const paper = PAPERS[sheet.paper] ?? PAPERS.A4!;
  const [paperW, paperH] = sheet.orientation === 'landscape' ? [paper[1], paper[0]] : paper;
  // The SecureCode keeps its exact size, so labels keep their designed size: scaling the artwork
  // would shrink the space the code sits in while the code stayed put.
  const labelW = page.width_mm;
  const labelH = page.height_mm;
  const scale = 1;
  const margin = Math.max(sheet.margin_mm, MIN_MARGIN_MM);
  const gutter = Math.max(sheet.gutter_mm, MIN_GUTTER_MM);
  const fit = (space: number, size: number) => (size > 0 ? Math.floor((space + gutter) / (size + gutter)) : 0);
  const maxColumns = fit(paperW - 2 * margin, labelW);
  const maxRows = fit(paperH - 2 * margin, labelH);
  const columns = Math.max(sheet.columns ? Math.min(sheet.columns, maxColumns) : maxColumns, 0);
  const rows = Math.max(sheet.rows ? Math.min(sheet.rows, maxRows) : maxRows, 0);

  let problem: string | null = null;
  if (maxColumns < 1 || maxRows < 1) {
    problem = `A ${labelW.toFixed(1)} × ${labelH.toFixed(1)} mm label doesn't fit on ${sheet.paper} with ${margin} mm margins. Use a bigger sheet, or smaller margins.`;
  }

  return {
    paper_width_mm: paperW,
    paper_height_mm: paperH,
    label_width_mm: Math.round(labelW * 100) / 100,
    label_height_mm: Math.round(labelH * 100) / 100,
    scale,
    margin_mm: margin,
    gutter_mm: gutter,
    columns,
    rows,
    max_columns: maxColumns,
    max_rows: maxRows,
    per_sheet: columns * rows,
    crop_marks: sheet.crop_marks,
    problem,
  };
}

/** Top-left corner of each label on the sheet, in mm, reading order. */
export function slotOrigins(layout: SheetLayout): { x: number; y: number }[] {
  const stepX = layout.label_width_mm + layout.gutter_mm;
  const stepY = layout.label_height_mm + layout.gutter_mm;
  const slots: { x: number; y: number }[] = [];
  for (let r = 0; r < layout.rows; r += 1) {
    for (let c = 0; c < layout.columns; c += 1) {
      slots.push({ x: layout.margin_mm + c * stepX, y: layout.margin_mm + r * stepY });
    }
  }
  return slots;
}

export function sheetsFor(quantity: number, perSheet: number): number {
  return perSheet > 0 ? Math.ceil(quantity / perSheet) : 0;
}
