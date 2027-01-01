import { useEffect, useState } from 'react';
import { errorText } from '../lib/api';
import { footprintMm } from './ArtworkEditor';
import { MIN_GUTTER_MM, PAPERS, defaultSheet, sheetLayout, slotOrigins } from '../lib/sheet';
import type { ArtworkConfig, Placement, Sheet } from '../lib/types';
import { useUnsaved } from '../lib/unsaved';
import { Chip } from './ui';

const same = (a: Sheet, b: Sheet) =>
  a.enabled === b.enabled && a.paper === b.paper && a.orientation === b.orientation &&
  a.margin_mm === b.margin_mm && a.gutter_mm === b.gutter_mm &&
  a.columns === b.columns && a.rows === b.rows && a.crop_marks === b.crop_marks;

/** The sheet drawn to scale: labels in their grid, each with its code at true size. */
function SheetPreview({ config, sheet, placement }: { config: ArtworkConfig; sheet: Sheet; placement: Placement }) {
  const page = config.pages[placement.page] ?? config.pages[0];
  if (!page) return null;
  const layout = sheetLayout(sheet ?? defaultSheet(), page, placement, config.quiet_mm);
  const slots = slotOrigins(layout);
  const foot = footprintMm(placement.size_mm, placement.white_backing, config.quiet_mm);
  return (
    <svg
      viewBox={`0 0 ${layout.paper_width_mm} ${layout.paper_height_mm}`}
      style={{ width: '100%', maxWidth: 260, height: 'auto', border: '1px solid var(--line)', background: 'var(--paper)' }}
      role="img"
      aria-label={`${layout.columns} by ${layout.rows} labels on ${sheet.paper}`}
    >
      {slots.map((slot, i) => (
        <g key={i}>
          <rect x={slot.x} y={slot.y} width={layout.label_width_mm} height={layout.label_height_mm}
                fill="var(--paper-cell)" stroke="var(--paper-note)" strokeWidth={0.4} />
          <rect x={slot.x + placement.x_mm * layout.scale} y={slot.y + placement.y_mm * layout.scale}
                width={foot} height={foot} fill="var(--proof)" opacity={0.75} />
        </g>
      ))}
    </svg>
  );
}

interface Props {
  config: ArtworkConfig;
  /** Standalone: the panel saves on its own. Omit when a page saves everything at once. */
  onSave?(sheet: Sheet): Promise<unknown>;
  /** Controlled mode: the page owns the settings. */
  value?: Sheet;
  onChange?(sheet: Sheet): void;
  /** The placement being edited, when it isn't saved yet. */
  placement?: Placement;
}

export default function SheetPanel({ config, onSave, value, onChange, placement: placementProp }: Props) {
  const saved = value ?? config.sheet ?? defaultSheet();
  const [own, setOwn] = useState<Sheet>(saved);
  const draft = value ?? own;
  const setDraft = (next: Sheet | ((current: Sheet) => Sheet)) => {
    const resolved = typeof next === 'function' ? (next as (c: Sheet) => Sheet)(draft) : next;
    if (onChange) onChange(resolved);
    else setOwn(resolved);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!value) setOwn(config.sheet ?? defaultSheet());
  }, [config.sheet, value]);

  const placement = placementProp ?? config.placement;
  const page = config.pages[placement.page] ?? config.pages[0];
  const dirty = Boolean(page) && !same(draft, config.sheet ?? defaultSheet());
  // Inside the print job form the page looks after its own changes.
  useUnsaved(Boolean(onSave) && dirty);
  if (!page) return null;
  const layout = sheetLayout(draft, page, placement, config.quiet_mm);
  const set = (changes: Partial<Sheet>) => {
    setDone(false);
    setDraft((d) => ({ ...d, ...changes }));
  };
  const multiPage = config.pages.length > 1;

  async function save() {
    if (!onSave) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(draft);
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel grid" style={{ gap: 12, marginTop: 14 }} aria-labelledby="sheet-title">
      <header style={{ margin: 0 }}>
        <h3 id="sheet-title">Sheet printing</h3>
        <span className="muted">Many labels per sheet, each with its own code</span>
      </header>
      {multiPage ? (
        <p className="notice warn">
          This artwork has {config.pages.length} pages. Printing several labels on a sheet needs a PDF with just the label page.
        </p>
      ) : (
        <>
          <label className="check" htmlFor="sheet-on">
            <input id="sheet-on" type="checkbox" checked={draft.enabled} disabled={multiPage}
                   onChange={(e) => set({ enabled: e.target.checked })} />
            <span>
              Print several labels per sheet
              <br />
              <span className="small muted">Off: one label per page, at the artwork's own size.</span>
            </span>
          </label>
          {draft.enabled ? (
            <div className="grid split" style={{ gap: 14 }}>
              <div className="grid" style={{ gap: 10 }}>
                <div className="inline">
                  <div className="field">
                    <label htmlFor="sheet-paper">Sheet size</label>
                    <select id="sheet-paper" value={draft.paper} onChange={(e) => set({ paper: e.target.value as Sheet['paper'] })}>
                      {Object.entries(PAPERS).map(([name, [w, h]]) => (
                        <option key={name} value={name}>
                          {name} · {w} × {h} mm
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sheet-orient">Orientation</label>
                    <select id="sheet-orient" value={draft.orientation}
                            onChange={(e) => set({ orientation: e.target.value as Sheet['orientation'] })}>
                      <option value="portrait">Portrait</option>
                      <option value="landscape">Landscape</option>
                    </select>
                  </div>
                </div>
                <div className="inline">
                  <div className="field">
                    <span className="label">Label size</span>
                    <p className="small" style={{ margin: 0 }}>
                      {page.width_mm} × {page.height_mm} mm, as designed
                    </p>
                    <span className="hint">Labels print at their own size so the SecureCode stays exactly as placed.</span>
                  </div>
                  <div className="field">
                    <label htmlFor="sheet-margin">Sheet margin (mm)</label>
                    <input id="sheet-margin" type="number" min={5} max={50} step={1} className="mono" value={draft.margin_mm}
                           onChange={(e) => set({ margin_mm: e.target.valueAsNumber })} />
                  </div>
                  <div className="field">
                    <label htmlFor="sheet-gutter">Gap between labels (mm)</label>
                    <input id="sheet-gutter" type="number" min={MIN_GUTTER_MM} max={60} step={1} className="mono" value={draft.gutter_mm}
                           onChange={(e) => set({ gutter_mm: e.target.valueAsNumber })} />
                    <span className="hint">At least {MIN_GUTTER_MM} mm, so there is room to cut.</span>
                  </div>
                </div>
                <div className="inline">
                  <div className="field">
                    <label htmlFor="sheet-cols">Columns</label>
                    <select id="sheet-cols" value={draft.columns ?? ''} onChange={(e) => set({ columns: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Fit as many ({layout.max_columns})</option>
                      {Array.from({ length: Math.max(layout.max_columns, 0) }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label htmlFor="sheet-rows">Rows</label>
                    <select id="sheet-rows" value={draft.rows ?? ''} onChange={(e) => set({ rows: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Fit as many ({layout.max_rows})</option>
                      {Array.from({ length: Math.max(layout.max_rows, 0) }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <label className="check" htmlFor="sheet-marks">
                  <input id="sheet-marks" type="checkbox" checked={draft.crop_marks} onChange={(e) => set({ crop_marks: e.target.checked })} />
                  Cut marks at each label's corners
                </label>
                <div className="list small">
                  <div>
                    <span>Labels per sheet</span>
                    <Chip tone={layout.problem ? 'bad' : 'ok'}>
                      {layout.problem ? 'Does not fit' : `${layout.columns} × ${layout.rows} = ${layout.per_sheet}`}
                    </Chip>
                  </div>
                  <div>
                    <span>SecureCode size and quality</span>
                    <Chip tone="ok">Unchanged</Chip>
                  </div>
                </div>
                {layout.problem ? <p className="notice error">{layout.problem}</p> : null}
              </div>
              <div className="grid" style={{ gap: 8, justifyItems: 'center' }}>
                <SheetPreview config={config} sheet={draft} placement={placement} />
                <span className="small muted">
                  {layout.label_width_mm} × {layout.label_height_mm} mm labels on {draft.paper}
                </span>
              </div>
            </div>
          ) : null}
          {error ? <p className="notice error" role="alert">{error}</p> : null}
          {done && !dirty ? (
            <p className="notice ok" role="status">
              {draft.enabled ? 'Sheet layout saved. New print files use it.' : 'Saved. New print files have one label per page.'}
            </p>
          ) : null}
          {onSave ? (
            <div className="actions">
              <button type="button" className="btn primary" disabled={!dirty || busy || Boolean(draft.enabled && layout.problem)} onClick={() => void save()}>
                {busy ? 'Saving…' : 'Save sheet layout'}
              </button>
              {dirty ? (
                <button type="button" className="btn" onClick={() => setDraft(config.sheet ?? defaultSheet())} disabled={busy}>
                  Undo changes
                </button>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </section>
  );
}
