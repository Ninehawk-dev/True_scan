import { MIN_QR_MM, type ArtworkConfig, type LabelFormat, type PatternSize, type Placement, type QrLink, type QrSide, type Rotation } from '../lib/types';
import { DEFAULT_QR_LINK, QR_SIDES, cornerQr, defaultBand, defaultJoinedQr, defaultQr, footprintMm, joinedQr } from './ArtworkEditor';
import Field from './Field';

const shown = (value: number) => (Number.isFinite(value) ? value : '');

/** What the small QR in the corner measures in print, without the white around it. */
export const cornerInkMm = (sizeMm: number) => ((sizeMm * 21) / 23).toFixed(1);

/** The QR on this label in a few words, for places that don't show its fields. */
export function qrInWords({ qr }: Placement): string {
  if (!qr) return 'None';
  if (qr.joined === 'corner') return `In the SecureCode's corner, ${cornerInkMm(qr.size_mm)} mm`;
  return qr.joined ? `Joined to the SecureCode, ${qr.size_mm} mm` : `On its own, ${qr.size_mm} mm`;
}

/** For a server whose QR address is a test one. The corner QR only opens the scanner, so it is left out. */
export function TestAddressNote({ placement: { qr } }: { placement: Placement }) {
  if (!qr || qr.joined === 'corner') return null;
  return <p className="notice warn">QR codes use a test address. Don't print these for sale: a printed QR address can never be changed.</p>;
}

/** Where the SecureCode sits on the label while a print job is made, with its two extras: the QR and the seal band. */
export default function PlacementFields({
  config,
  placement,
  format,
  testAddress,
  onChange,
}: {
  config: ArtworkConfig;
  placement: Placement;
  format: LabelFormat;
  /** The QR address is a test one: such labels must not be sold. */
  testAddress?: boolean;
  onChange(changes: Partial<Placement>): void;
}) {
  const page = config.pages[placement.page] ?? config.pages[0];
  if (!page) return null;
  const { qr, seam } = placement;
  const colour = format === 'NH-C1';
  const corner = qr?.joined === 'corner';
  const small = cornerQr(placement, config.quiet_mm);
  const link = qr && !corner ? (qr.link ?? 'label') : DEFAULT_QR_LINK;
  const ownQr = () => ({ ...defaultQr(page, placement, config.quiet_mm), link });
  const asOneMark = () => ({ ...(defaultJoinedQr(page, placement, config.quiet_mm) ?? joinedQr(placement, 'left', config.quiet_mm)), link });
  // The same QR the artwork page starts with: one mark with the code where there is room, else on its own.
  const firstQr = () => ({ ...(defaultJoinedQr(page, placement, config.quiet_mm) ?? defaultQr(page, placement, config.quiet_mm)), link: DEFAULT_QR_LINK });
  return (
    <>
      {config.pages.length > 1 ? (
        <Field id="run-page" label="Page">
          <select value={placement.page} onChange={(e) => onChange({ page: Number(e.target.value) })}>
            {config.pages.map((p, i) => (
              <option key={i} value={i}>
                Page {i + 1} · {p.width_mm} × {p.height_mm} mm
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <div className="inline">
        <Field id="run-x" label="From left edge (mm)">
          <input className="mono" type="number" min={0} step="any" value={shown(placement.x_mm)} onChange={(e) => onChange({ x_mm: e.target.valueAsNumber })} />
        </Field>
        <Field id="run-y" label="From top edge (mm)">
          <input className="mono" type="number" min={0} step="any" value={shown(placement.y_mm)} onChange={(e) => onChange({ y_mm: e.target.valueAsNumber })} />
        </Field>
      </div>
      <div className="inline">
        <Field id="run-size" label="SecureCode size">
          <select value={placement.size_mm} onChange={(e) => onChange({ size_mm: Number(e.target.value) as PatternSize })}>
            {([7.5, 15] as PatternSize[]).map((s) => (
              <option key={s} value={s}>
                {s} mm{s === 7.5 ? ' (recommended)' : ''} · {footprintMm(s, placement.white_backing, config.quiet_mm).toFixed(1)} mm block
              </option>
            ))}
          </select>
        </Field>
        <Field id="run-rot" label="Rotation">
          <select value={placement.rotation} onChange={(e) => onChange({ rotation: Number(e.target.value) as Rotation })}>
            {[0, 90, 180, 270].map((r) => (
              <option key={r} value={r}>
                {r}° clockwise
              </option>
            ))}
          </select>
        </Field>
      </div>
      <label className="check" htmlFor="run-white">
        <input id="run-white" type="checkbox" checked={placement.white_backing} onChange={(e) => onChange({ white_backing: e.target.checked })} />
        <span>
          Paper-white margin behind the code
          <br />
          <span className="small muted">Leave on unless your artwork already has a white patch there.</span>
        </span>
      </label>
      <label className="check" htmlFor="run-qr">
        <input id="run-qr" type="checkbox" checked={Boolean(qr)} onChange={(e) => onChange({ qr: e.target.checked ? (colour ? small : firstQr()) : null })} />
        <span>
          QR code for shoppers to scan
          <br />
          <span className="small muted">
            {corner ? 'The same QR on every label. It opens the scanner.' : `Any phone camera opens it. At least ${MIN_QR_MM} mm square, flat, printed black on white.`}
          </span>
        </span>
      </label>
      {qr ? (
        <div className="inline">
          <Field id="run-qr-place" label="Where the QR goes">
            <select
              value={corner ? 'corner' : qr.joined ? 'joined' : 'own'}
              onChange={(e) => onChange({ qr: e.target.value === 'corner' ? small : e.target.value === 'joined' ? asOneMark() : ownQr() })}
            >
              {colour ? <option value="corner">In the SecureCode's corner, {cornerInkMm(small.size_mm)} mm</option> : null}
              <option value="joined">Joined to the SecureCode, as one mark</option>
              <option value="own">On its own, {MIN_QR_MM} mm or larger</option>
            </select>
          </Field>
          {qr.joined && !corner ? (
            <Field id="run-qr-side" label="On which side">
              <select value={qr.joined} onChange={(e) => onChange({ qr: { ...joinedQr(placement, e.target.value as QrSide, config.quiet_mm), link } })}>
                {QR_SIDES.map((side) => (
                  <option key={side} value={side}>
                    {side.charAt(0).toUpperCase() + side.slice(1)}
                  </option>
                ))}
              </select>
            </Field>
          ) : null}
        </div>
      ) : null}
      {qr && !corner ? (
        <Field id="run-qr-link" label="What the QR opens" hint={link === 'common' ? 'The same QR on every label.' : 'A different QR on every label.'}>
          <select value={link} onChange={(e) => onChange({ qr: { ...qr, link: e.target.value as QrLink } })}>
            <option value="common">The TrueScan scanner</option>
            <option value="label">This label's own page</option>
          </select>
        </Field>
      ) : null}
      {testAddress ? <TestAddressNote placement={placement} /> : null}
      {qr && !qr.joined ? (
        <div className="inline">
          <Field id="run-qr-x" label="QR from left (mm)">
            <input className="mono" type="number" min={0} step="any" value={shown(qr.x_mm)} onChange={(e) => onChange({ qr: { ...qr, x_mm: e.target.valueAsNumber } })} />
          </Field>
          <Field id="run-qr-y" label="QR from top (mm)">
            <input className="mono" type="number" min={0} step="any" value={shown(qr.y_mm)} onChange={(e) => onChange({ qr: { ...qr, y_mm: e.target.valueAsNumber } })} />
          </Field>
          <Field id="run-qr-size" label="QR size (mm)">
            <input className="mono" type="number" min={MIN_QR_MM} step="any" value={shown(qr.size_mm)} onChange={(e) => onChange({ qr: { ...qr, size_mm: e.target.valueAsNumber } })} />
          </Field>
        </div>
      ) : null}
      <label className="check" htmlFor="run-seam">
        <input id="run-seam" type="checkbox" checked={Boolean(seam)} onChange={(e) => onChange({ seam: e.target.checked ? defaultBand(page, placement, config.quiet_mm) : null })} />
        <span>
          Seal band across the opening
          <br />
          <span className="small muted">Optional. It only shows whether the pack has been opened; the SecureCode still checks the label.</span>
        </span>
      </label>
      {seam ? (
        <div className="inline">
          {(['x_mm', 'y_mm', 'width_mm', 'height_mm'] as const).map((key) => (
            <Field key={key} id={`run-seam-${key}`} label={`Band ${key === 'x_mm' ? 'from left' : key === 'y_mm' ? 'from top' : key === 'width_mm' ? 'width' : 'height'} (mm)`}>
              <input className="mono" type="number" min={0} step="any" value={shown(seam[key])} onChange={(e) => onChange({ seam: { ...seam, [key]: e.target.valueAsNumber } })} />
            </Field>
          ))}
        </div>
      ) : null}
    </>
  );
}
