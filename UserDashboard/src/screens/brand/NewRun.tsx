import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PagePreview, footprintMm, placementProblem } from '../../components/ArtworkEditor';
import PdfPreview from '../../components/PdfPreview';
import ProductFields, { emptyProduct, productPayload, productProblem } from '../../components/ProductFields';
import SheetPanel from '../../components/SheetPanel';
import { Chip, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatNumber, serialRange } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { defaultSheet, sheetLayout, sheetsFor } from '../../lib/sheet';
import type { ArtworkConfig, PatternSize, Placement, PrintJob, ProductDetails, Rotation, Sheet, TeamMember } from '../../lib/types';

export default function NewRun() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const toast = useToast();
  const { account, viewBrand, isBrandAdmin } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? '';

  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);
  const team = useLoad((signal) => (isBrandAdmin ? api.get<TeamMember[]>('/api/brand/team', undefined, signal) : Promise.resolve([])), [api, isBrandAdmin]);
  const partners = (team.data ?? []).filter((m) => m.role === 'partner');

  const [config, setConfig] = useState<ArtworkConfig | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [placement, setPlacement] = useState<Placement>({ page: 0, x_mm: 5, y_mm: 5, size_mm: 15, rotation: 0, white_backing: true });
  const [sheet, setSheet] = useState<Sheet>(defaultSheet());
  const [product, setProduct] = useState<ProductDetails>(() => emptyProduct(brandName));
  const [run, setRun] = useState({ name: '', quantity: 100, prefix: '', start: 1, digits: 5, partner: '', due: '' });
  const [job, setJob] = useState<PrintJob | null>(null);
  const [sheetBytes, setSheetBytes] = useState<ArrayBuffer | null>(null);
  const [downloading, setDownloading] = useState<number | null>(null);
  const save = useAction();

  const loadPdf = useMemo(() => (config ? () => api.bytes(`/api/brand/artwork/${config.id}/file`) : async () => new ArrayBuffer(0)), [api, config]);
  const page = config?.pages[placement.page] ?? config?.pages[0];
  const layout = config && page ? sheetLayout(sheet, page, placement, config.quiet_mm) : null;
  const perSheet = sheet.enabled && layout ? layout.per_sheet : 1;
  const foot = footprintMm(placement.size_mm, placement.white_backing, config?.quiet_mm ?? 1);
  const codeShare = page ? foot / page.width_mm : 0;

  async function chooseFile(file: File, name: string) {
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append('name', name.trim() || file.name.replace(/\.pdf$/i, ''));
      form.append('file', file);
      const created = await api.postForm<ArtworkConfig>('/api/brand/artwork', form);
      setConfig(created);
      setPlacement(created.placement);
      setSheet(created.sheet ?? defaultSheet());
      configs.reload();
    } catch (err) {
      setUploadError(errorText(err));
    } finally {
      setUploading(false);
    }
  }

  function useExisting(id: number) {
    const found = (configs.data ?? []).find((c) => c.id === id) ?? null;
    setConfig(found);
    if (found) {
      setPlacement(found.placement);
      setSheet(found.sheet ?? defaultSheet());
    }
  }

  const [first, last] = serialRange(run.prefix, Number.isFinite(run.start) ? run.start : 0, run.digits, Math.max(run.quantity || 1, 1));
  const problem = !config
    ? 'Choose or upload the artwork first.'
    : placementProblem(placement, config.pages, config.quiet_mm)
      ?? (sheet.enabled ? layout?.problem ?? null : null)
      ?? (!run.name.trim() ? 'Name this run.' : null)
      ?? (!Number.isInteger(run.quantity) || run.quantity < 1 || run.quantity > 5000 ? 'Quantity must be between 1 and 5,000.' : null)
      ?? (String(run.start + run.quantity - 1).length > run.digits ? `Serials need more than ${run.digits} digits for this range.` : null)
      ?? productProblem(product);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!config || problem) return;
    const created = await save.run(async () => {
      const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${config.id}`, { placement, sheet });
      setConfig(updated);
      const madeJob = await api.post<PrintJob>('/api/brand/print-jobs', {
        name: run.name.trim(),
        config_id: config.id,
        quantity: run.quantity,
        serial_prefix: run.prefix,
        serial_start: run.start,
        serial_digits: run.digits,
        per_file: Math.min(Math.max(perSheet * 2, 5), 100),
        product: productPayload(product),
        partner_account_id: run.partner ? Number(run.partner) : null,
        due_on: run.due || null,
      });
      // The labels exist now: a preview that fails must not hide that.
      let bytes: ArrayBuffer | null = null;
      try {
        bytes = await api.bytes(`/api/brand/print-jobs/${madeJob.id}/files/0`, { preview: true });
      } catch {
        bytes = null;
      }
      return { job: madeJob, bytes };
    });
    if (!created) return;
    setJob(created.job);
    setSheetBytes(created.bytes);
    toast(`${formatNumber(created.job.quantity)} labels created`);
  }

  async function download(index: number) {
    if (!job) return;
    setDownloading(index);
    try {
      const file = job.files[index];
      await api.download(`/api/brand/print-jobs/${job.id}/files/${index}`, undefined, `${job.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setDownloading(null);
    }
  }

  if (job) {
    return (
      <>
        <PageHead
          title={job.name}
          description={
            <>
              {formatNumber(job.quantity)} labels created · <span className="mono">{job.first_serial} → {job.last_serial}</span>
              {sheet.enabled && layout ? ` · ${layout.columns} × ${layout.rows} per ${sheet.paper} sheet` : ' · one label per page'}
            </>
          }
          actions={
            <>
              <Link className="btn" to={`/brand/bulk/jobs/${job.id}`}>
                Open the run
              </Link>
              <button type="button" className="btn primary" disabled={downloading !== null} onClick={() => void download(0)}>
                {downloading === 0 ? 'Preparing…' : 'Download print file 1'}
              </button>
            </>
          }
        />
        <div className="grid split">
          <section className="panel" aria-labelledby="preview-title">
            <header>
              <h3 id="preview-title">Your first sheet</h3>
              <span className="muted">Exactly what prints</span>
            </header>
            <PdfPreview bytes={sheetBytes} label={sheet.enabled ? `${sheet.paper} sheet` : 'Label page'} maxWidth={420} />
          </section>
          <section className="panel grid" style={{ gap: 12 }} aria-labelledby="files-title">
            <h3 id="files-title">Print files</h3>
            <p className="small muted">
              {job.files.length} file{job.files.length === 1 ? '' : 's'}
              {sheet.enabled && perSheet ? ` · ${sheetsFor(job.quantity, perSheet)} sheet${sheetsFor(job.quantity, perSheet) === 1 ? '' : 's'} in total` : ''}. Print at
              100% scale, with "fit to page" off.
            </p>
            <div className="list small">
              {job.files.map((file) => (
                <div key={file.index}>
                  <span className="mono">
                    {file.from_serial} → {file.to_serial}
                  </span>
                  <button type="button" className="btn small" disabled={downloading !== null} onClick={() => void download(file.index)}>
                    {downloading === file.index ? 'Preparing…' : 'Download'}
                  </button>
                </div>
              ))}
            </div>
            <Link className="btn" to="/brand/bulk">
              Back to bulk labels
            </Link>
          </section>
        </div>
      </>
    );
  }

  return (
    <form onSubmit={submit} noValidate>
      <PageHead
        title="New label run"
        description="Artwork, code placement, sheet layout and product details in one go. One save creates the labels and the print files."
      />
      <div className="stack">
        <section className="panel grid" style={{ gap: 12 }} aria-labelledby="art-title">
          <header style={{ margin: 0 }}>
            <h3 id="art-title">1. Artwork</h3>
            <span className="muted">A print-ready PDF of one label</span>
          </header>
          {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
          <div className="inline" style={{ alignItems: 'flex-end' }}>
            <div className="field">
              <label htmlFor="run-existing">Use artwork you already uploaded</label>
              <select id="run-existing" value={config?.id ?? ''} onChange={(e) => (e.target.value ? useExisting(Number(e.target.value)) : setConfig(null))}>
                <option value="">Choose…</option>
                {(configs.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.pages[0]?.width_mm} × {c.pages[0]?.height_mm} mm
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="run-file">or upload a new one</label>
              <input id="run-file" type="file" accept="application/pdf,.pdf" disabled={uploading}
                     onChange={(e) => {
                       const file = e.target.files?.[0];
                       e.target.value = '';
                       if (file) void chooseFile(file, file.name.replace(/\.pdf$/i, ''));
                     }} />
              <span className="hint">{uploading ? 'Uploading…' : 'It uploads straight away so you can place the code on it.'}</span>
            </div>
          </div>
          {uploadError ? <p className="notice error" role="alert">{uploadError}</p> : null}
          {config ? (
            <p className="small muted">
              <b>{config.name}</b> · {config.pages[0]?.width_mm} × {config.pages[0]?.height_mm} mm · {config.filename}
            </p>
          ) : null}
        </section>

        {config && page ? (
          <>
            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="place-title">
              <header style={{ margin: 0 }}>
                <h3 id="place-title">2. Place the SecureCode</h3>
                <span className="muted">Drag it, or type the position</span>
              </header>
              <div className="grid split">
                <div className="artboard">
                  <PagePreview loadPdf={loadPdf} fileVersion={config.artwork_url} page={page} placement={placement}
                               quietMm={config.quiet_mm} onMove={(x_mm, y_mm) => setPlacement((p) => ({ ...p, x_mm, y_mm }))} />
                </div>
                <div className="grid" style={{ gap: 10 }}>
                  <div className="inline">
                    <div className="field">
                      <label htmlFor="run-x">From left edge (mm)</label>
                      <input id="run-x" className="mono" type="number" min={0} step="any" value={Number.isFinite(placement.x_mm) ? placement.x_mm : ''}
                             onChange={(e) => setPlacement((p) => ({ ...p, x_mm: e.target.valueAsNumber }))} />
                    </div>
                    <div className="field">
                      <label htmlFor="run-y">From top edge (mm)</label>
                      <input id="run-y" className="mono" type="number" min={0} step="any" value={Number.isFinite(placement.y_mm) ? placement.y_mm : ''}
                             onChange={(e) => setPlacement((p) => ({ ...p, y_mm: e.target.valueAsNumber }))} />
                    </div>
                  </div>
                  <div className="inline">
                    <div className="field">
                      <label htmlFor="run-size">Pattern size</label>
                      <select id="run-size" value={placement.size_mm} onChange={(e) => setPlacement((p) => ({ ...p, size_mm: Number(e.target.value) as PatternSize }))}>
                        {([15, 7.5] as PatternSize[]).map((s) => (
                          <option key={s} value={s}>
                            {s} mm · {footprintMm(s, placement.white_backing, config.quiet_mm).toFixed(1)} mm block
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="run-rot">Rotation</label>
                      <select id="run-rot" value={placement.rotation} onChange={(e) => setPlacement((p) => ({ ...p, rotation: Number(e.target.value) as Rotation }))}>
                        {[0, 90, 180, 270].map((r) => (
                          <option key={r} value={r}>{r}° clockwise</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <label className="check" htmlFor="run-white">
                    <input id="run-white" type="checkbox" checked={placement.white_backing}
                           onChange={(e) => setPlacement((p) => ({ ...p, white_backing: e.target.checked }))} />
                    <span>
                      Paper-white margin behind the code
                      <br />
                      <span className="small muted">Leave on unless your artwork already has a white patch there.</span>
                    </span>
                  </label>
                  {codeShare > 0.6 ? (
                    <p className="notice warn">
                      The code covers {Math.round(codeShare * 100)}% of the label's width. Check the preview after saving — on a small label it can
                      sit over your design.
                    </p>
                  ) : null}
                </div>
              </div>
            </section>

            <SheetPanel config={config} value={sheet} onChange={setSheet} placement={placement} />

            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="run-title">
              <header style={{ margin: 0 }}>
                <h3 id="run-title">4. The run</h3>
                <span className="muted">
                  {sheet.enabled && layout && layout.per_sheet
                    ? `${formatNumber(sheetsFor(run.quantity || 0, layout.per_sheet))} sheet(s) of ${layout.per_sheet}`
                    : 'One label per page'}
                </span>
              </header>
              <div className="inline">
                <div className="field">
                  <label htmlFor="run-name">Run name</label>
                  <input id="run-name" maxLength={120} value={run.name} onChange={(e) => setRun({ ...run, name: e.target.value })} placeholder="e.g. Cap seals, October" />
                </div>
                <div className="field">
                  <label htmlFor="run-qty">Quantity</label>
                  <input id="run-qty" type="number" min={1} max={5000} value={Number.isFinite(run.quantity) ? run.quantity : ''}
                         onChange={(e) => setRun({ ...run, quantity: e.target.valueAsNumber })} />
                </div>
              </div>
              <div className="inline">
                <div className="field">
                  <label htmlFor="run-prefix">Serial prefix</label>
                  <input id="run-prefix" className="mono" maxLength={20} value={run.prefix} onChange={(e) => setRun({ ...run, prefix: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="run-start">First number</label>
                  <input id="run-start" type="number" min={0} value={Number.isFinite(run.start) ? run.start : ''} onChange={(e) => setRun({ ...run, start: e.target.valueAsNumber })} />
                </div>
                <div className="field">
                  <label htmlFor="run-digits">Digits</label>
                  <select id="run-digits" value={run.digits} onChange={(e) => setRun({ ...run, digits: Number(e.target.value) })}>
                    {[3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="run-partner">Printing partner</label>
                  <select id="run-partner" value={run.partner} disabled={!isBrandAdmin} onChange={(e) => setRun({ ...run, partner: e.target.value })}>
                    <option value="">Not assigned</option>
                    {partners.map((p) => (
                      <option key={p.id} value={p.id}>{p.company || p.name || p.username}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="run-due">Due</label>
                  <input id="run-due" type="date" value={run.due} onChange={(e) => setRun({ ...run, due: e.target.value })} />
                </div>
              </div>
              <p className="small muted">
                Serials <span className="mono">{first} → {last}</span>
              </p>
            </section>

            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="product-title">
              <header style={{ margin: 0 }}>
                <h3 id="product-title">5. Product details</h3>
                <span className="muted">Shown to shoppers after a genuine scan</span>
              </header>
              <ProductFields idPrefix="run-product" value={product} onChange={setProduct} />
            </section>

            <section className="panel grid" style={{ gap: 10 }}>
              <div className="list small">
                <div>
                  <span>Labels</span>
                  <Chip tone="neutral">{formatNumber(run.quantity || 0)}</Chip>
                </div>
                <div>
                  <span>Per sheet</span>
                  <Chip tone={sheet.enabled && layout?.problem ? 'bad' : 'ok'}>
                    {sheet.enabled && layout ? (layout.problem ? 'Does not fit' : `${layout.columns} × ${layout.rows} = ${layout.per_sheet}`) : '1 per page'}
                  </Chip>
                </div>
                <div>
                  <span>SecureCode size and quality</span>
                  <Chip tone="ok">Unchanged</Chip>
                </div>
              </div>
              {save.error ? <p className="notice error" role="alert">{save.error}</p> : null}
              <div className="actions">
                <button type="submit" className="btn primary" disabled={save.busy || Boolean(problem)}>
                  {save.busy ? 'Creating labels…' : 'Save and create labels'}
                </button>
                <button type="button" className="btn" onClick={() => navigate('/brand/bulk')} disabled={save.busy}>
                  Cancel
                </button>
                {problem ? <span className="small muted">{problem}</span> : null}
              </div>
            </section>
          </>
        ) : null}
        {configs.loading && !configs.data ? <Loading /> : null}
      </div>
    </form>
  );
}
