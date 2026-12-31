import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MIN_QR_MM } from '../../lib/types';
import {
  PagePreview, cornerQr, defaultBand, defaultQr, footprintMm, placementProblem, withJoinedQr, withQrFor,
} from '../../components/ArtworkEditor';
import PdfPreview from '../../components/PdfPreview';
import ProductFields, { emptyProduct, productPayload, productProblems } from '../../components/ProductFields';
import SheetPanel from '../../components/SheetPanel';
import { Chip, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import VendorSelect from '../../components/VendorSelect';
import { errorText } from '../../lib/api';
import { formatNumber, serialRange } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { defaultSheet, sheetLayout, sheetsFor } from '../../lib/sheet';
import type {
  ArtworkConfig,
  JobCheckResult,
  LabelFormat,
  PatternSize,
  Placement,
  PrintJob,
  ProductDetails,
  Rotation,
  RunDefaultsResponse,
  Sheet,
} from '../../lib/types';

type Step = 1 | 2 | 3;
type Fields = Partial<Record<keyof ProductDetails, string>>;

const STEPS = ['Product', 'Batch', 'Artwork and print'];
const FORMAT_NAMES: Record<LabelFormat, string> = {
  'NH-C1': 'Colour matrix NH-C1',
  classic: 'Classic (two Data Matrix codes)',
};
/** What stays the same from one batch to the next, and what changes with each one. */
const PRODUCT_KEYS: (keyof ProductDetails)[] = ['name', 'brand', 'origin', 'description', 'fssai_license'];
const BATCH_KEYS: (keyof ProductDetails)[] = ['batch_no', 'mfg_date', 'expiry_date'];

interface Run {
  name: string;
  nameTouched: boolean;
  quantity: number;
  prefix: string;
  start: number;
  digits: number;
  /** null means "choose for me": as many labels per file as fills whole sheets, up to 100. */
  perFile: number | null;
  vendor: number | null;
  due: string;
}

const blankRun: Run = { name: '', nameTouched: false, quantity: 100, prefix: '', start: 1, digits: 5, perFile: null, vendor: null, due: '' };

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return '';
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** A whole number of sheets per file, as close to 100 labels as it gets (the most a file can hold). */
function autoPerFile(perSheet: number): number {
  return perSheet > 1 && perSheet <= 100 ? Math.max(5, Math.floor(100 / perSheet) * perSheet) : 100;
}

function pickFields(all: Fields, keys: (keyof ProductDetails)[]): Fields {
  const found: Fields = {};
  for (const key of keys) if (all[key]) found[key] = all[key];
  return found;
}

/** The scannable QR and the seal band: optional extras on the label, each with its position. */
function CodeExtras({ config, placement, onChange, testAddress, format }: { config: ArtworkConfig; placement: Placement; onChange(next: Placement): void; testAddress?: boolean; format: LabelFormat }) {
  const page = config.pages[placement.page] ?? config.pages[0];
  if (!page) return null;
  const { qr, seam } = placement;
  const num = (value: number) => (Number.isFinite(value) ? value : '');
  const colour = format === 'NH-C1';
  const corner = qr?.joined === 'corner';
  const small = cornerQr(placement, config.quiet_mm);
  const ownQr = () => defaultQr(page, placement, config.quiet_mm);
  return (
    <div className="grid" style={{ gap: 12 }}>
      <label className="check" htmlFor="run-qr">
        <input id="run-qr" type="checkbox" checked={Boolean(qr)}
               onChange={(e) => onChange({ ...placement, qr: e.target.checked ? (colour ? small : ownQr()) : null })} />
        <span>
          QR code for shoppers to scan
          <br />
          <span className="small muted">
            {corner
              ? 'The same QR on every label. It opens the scanner.'
              : `Opens the verification page for this exact label. At least ${MIN_QR_MM} mm square, flat, printed black on white.`}
          </span>
        </span>
      </label>
      {qr && colour ? (
        <div className="field">
          <label htmlFor="run-qr-place">Where the QR goes</label>
          <select id="run-qr-place" value={corner ? 'corner' : 'own'}
                  onChange={(e) => onChange({ ...placement, qr: e.target.value === 'corner' ? small : ownQr() })}>
            <option value="corner">In the SecureCode's corner, {((small.size_mm * 21) / 23).toFixed(1)} mm</option>
            <option value="own">On its own, {MIN_QR_MM} mm or larger</option>
          </select>
        </div>
      ) : null}
      {qr && !corner && testAddress ? (
        <p className="notice warn">
          QR codes use a test address. Don't print these for sale: a printed QR address can never be changed.
        </p>
      ) : null}
      {qr && !qr.joined ? (
        <div className="inline">
          <div className="field">
            <label htmlFor="run-qr-x">QR from left (mm)</label>
            <input id="run-qr-x" className="mono" type="number" min={0} step="any" value={num(qr.x_mm)}
                   onChange={(e) => onChange({ ...placement, qr: { ...qr, x_mm: e.target.valueAsNumber } })} />
          </div>
          <div className="field">
            <label htmlFor="run-qr-y">QR from top (mm)</label>
            <input id="run-qr-y" className="mono" type="number" min={0} step="any" value={num(qr.y_mm)}
                   onChange={(e) => onChange({ ...placement, qr: { ...qr, y_mm: e.target.valueAsNumber } })} />
          </div>
          <div className="field">
            <label htmlFor="run-qr-size">QR size (mm)</label>
            <input id="run-qr-size" className="mono" type="number" min={MIN_QR_MM} step="any" value={num(qr.size_mm)}
                   onChange={(e) => onChange({ ...placement, qr: { ...qr, size_mm: e.target.valueAsNumber } })} />
          </div>
        </div>
      ) : null}
      <label className="check" htmlFor="run-seam">
        <input id="run-seam" type="checkbox" checked={Boolean(seam)}
               onChange={(e) => onChange({ ...placement, seam: e.target.checked ? defaultBand(page, placement, config.quiet_mm) : null })} />
        <span>
          Seal band across the opening
          <br />
          <span className="small muted">Optional. Shows whether the pack has been opened. The SecureCode still decides whether it is genuine.</span>
        </span>
      </label>
      {seam ? (
        <div className="inline">
          {(['x_mm', 'y_mm', 'width_mm', 'height_mm'] as const).map((key) => (
            <div className="field" key={key}>
              <label htmlFor={`run-seam-${key}`}>
                Band {key === 'x_mm' ? 'from left' : key === 'y_mm' ? 'from top' : key === 'width_mm' ? 'width' : 'height'} (mm)
              </label>
              <input id={`run-seam-${key}`} className="mono" type="number" min={0} step="any" value={num(seam[key])}
                     onChange={(e) => onChange({ ...placement, seam: { ...seam, [key]: e.target.valueAsNumber } })} />
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default function NewRun() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const { account, viewBrand, isBrandAdmin } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? '';

  const overview = useLoad((signal) => api.get<RunDefaultsResponse>('/api/brand/run-defaults', undefined, signal), [api]);
  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);

  const [step, setStep] = useState<Step>(1);
  const [picked, setPicked] = useState<string | null>(null);
  const [loadingPick, setLoadingPick] = useState(false);
  const [pickError, setPickError] = useState<string | null>(null);
  const [product, setProduct] = useState<ProductDetails>(() => emptyProduct(brandName));
  const [shelfDays, setShelfDays] = useState<number | null>(null);
  const expiryTouched = useRef(false);
  const [run, setRun] = useState<Run>(blankRun);
  // Colour-matrix labels are still being tested: only platform staff can make them, and for staff they
  // are what a run makes unless classic is chosen.
  const isStaff = account?.role === 'godmode';
  const [staffFormat, setStaffFormat] = useState<LabelFormat>('NH-C1');
  const labelFormat: LabelFormat = isStaff ? staffFormat : 'classic';
  const [tried, setTried] = useState<{ 1: boolean; 2: boolean }>({ 1: false, 2: false });
  const [serverProblems, setServerProblems] = useState<{ field: string; message: string }[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [nextFree, setNextFree] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  const [wantConfig, setWantConfig] = useState<number | null>(() => {
    const id = Number(params.get('newJob'));
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [config, setConfig] = useState<ArtworkConfig | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [placement, setPlacement] = useState<Placement>({ page: 0, x_mm: 5, y_mm: 5, size_mm: 7.5, rotation: 0, white_backing: true });
  const [sheet, setSheet] = useState<Sheet>(defaultSheet());
  const [proofBytes, setProofBytes] = useState<ArrayBuffer | null>(null);
  const proof = useAction();
  const create = useAction();

  const [job, setJob] = useState<PrintJob | null>(null);
  const [sheetBytes, setSheetBytes] = useState<ArrayBuffer | null>(null);
  const [downloading, setDownloading] = useState<number | 'all' | null>(null);

  const loadPdf = useMemo(() => (config ? () => api.bytes(`/api/brand/artwork/${config.id}/file`) : async () => new ArrayBuffer(0)), [api, config]);
  const page = config?.pages[placement.page] ?? config?.pages[0];
  const layout = config && page ? sheetLayout(sheet, page, placement, config.quiet_mm) : null;
  const perSheet = sheet.enabled && layout ? layout.per_sheet : 1;
  const foot = footprintMm(placement.size_mm, placement.white_backing, config?.quiet_mm ?? 1);
  const codeShare = page ? foot / page.width_mm : 0;
  const perFile = run.perFile ?? autoPerFile(perSheet);

  const autoName = `${product.name.trim()} ${product.batch_no.trim()}`.trim().slice(0, 120);
  const runName = run.nameTouched ? run.name : autoName;
  const validQuantity = Number.isInteger(run.quantity) && run.quantity >= 1 && run.quantity <= 5000;
  const [first, last] = serialRange(run.prefix, Number.isFinite(run.start) ? run.start : 0, run.digits, validQuantity ? run.quantity : 1);

  const clientProblems = productProblems(product);
  const serverFor = (field: string) => serverProblems.find((p) => p.field === field)?.message ?? null;
  const fieldErrors = (keys: (keyof ProductDetails)[], show: boolean): Fields => {
    const out: Fields = show ? pickFields(clientProblems, keys) : {};
    for (const key of keys) {
      const fromServer = serverFor(`product.${key}`);
      if (fromServer && !out[key]) out[key] = fromServer;
    }
    return out;
  };

  const batchProblem =
    !validQuantity
      ? 'Quantity must be between 1 and 5,000.'
      : !/^[A-Za-z0-9-]*$/.test(run.prefix)
        ? 'Serial prefixes can use letters, numbers and hyphens.'
        : !Number.isInteger(run.start) || run.start < 0
          ? 'Enter the first serial number.'
          : String(run.start + run.quantity - 1).length > run.digits
            ? `${formatNumber(run.quantity)} labels starting at ${run.start} need more than ${run.digits} digits. Choose more digits or a lower start.`
            : null;

  function editProduct(next: ProductDetails) {
    setServerProblems([]);
    setStepError(null);
    // The expiry follows the manufactured date, by the shelf life of the last batch, until it is typed by hand.
    if (next.expiry_date !== product.expiry_date) expiryTouched.current = true;
    if (next.mfg_date !== product.mfg_date && !expiryTouched.current && shelfDays) next = { ...next, expiry_date: addDays(next.mfg_date, shelfDays) };
    setProduct(next);
  }

  function editRun(patch: Partial<Run>) {
    setServerProblems([]);
    setStepError(null);
    setRun((current) => ({ ...current, ...patch }));
  }

  // The next free number for a new product, as soon as the list of earlier runs is known.
  useEffect(() => {
    if (picked === null && overview.data) setRun((r) => ({ ...r, start: overview.data?.next_serial_start ?? r.start }));
  }, [picked, overview.data]);

  function applyConfig(found: ArtworkConfig | null) {
    setConfig(found);
    setProofBytes(null);
    if (found) {
      const on = found.pages[found.placement.page] ?? found.pages[0];
      setPlacement(on ? withQrFor(labelFormat, found.placement, on, found.quiet_mm) : found.placement);
      setSheet(found.sheet ?? defaultSheet());
    }
  }

  /** A colour label starts with the small QR in its corner; a classic label can't carry that one. */
  function chooseFormat(format: LabelFormat) {
    setStaffFormat(format);
    if (config && page) setPlacement((p) => withQrFor(format, p, page, config.quiet_mm));
  }

  /** Every change to the placement goes through here, so a joined QR follows the code. */
  function place(changes: Partial<Placement>) {
    setPlacement((p) => withJoinedQr({ ...p, ...changes }, config?.quiet_mm));
  }

  // Artwork chosen by the link (?newJob=) or remembered from the last run of the product.
  useEffect(() => {
    if (wantConfig === null || !configs.data) return;
    const found = configs.data.find((c) => c.id === wantConfig);
    if (found) applyConfig(found);
    setWantConfig(null);
  }, [wantConfig, configs.data]);

  async function pickProduct(name: string | null): Promise<boolean> {
    setPickError(null);
    if (name === null) {
      setPicked(null);
      setShelfDays(null);
      expiryTouched.current = false;
      setProduct(emptyProduct(brandName));
      setRun({ ...blankRun, start: overview.data?.next_serial_start ?? 1 });
      return true;
    }
    setLoadingPick(true);
    try {
      const found = await api.get<RunDefaultsResponse>('/api/brand/run-defaults', { product: name });
      const d = found.defaults;
      if (!d) {
        setPickError('Could not find the last run of that product. Enter its details instead.');
        return false;
      }
      setPicked(name);
      setShelfDays(d.shelf_days);
      expiryTouched.current = false;
      // Everything about the product carries over; the batch is new.
      setProduct({ ...emptyProduct(brandName), ...d.product, batch_no: '', mfg_date: '', expiry_date: '' });
      setRun({ ...blankRun, quantity: d.quantity, prefix: d.serial_prefix, digits: d.serial_digits, start: d.serial_start, vendor: isBrandAdmin ? d.vendor_id : null });
      if (d.config_id) setWantConfig(d.config_id);
      return true;
    } catch (err) {
      setPickError(errorText(err));
      return false;
    } finally {
      setLoadingPick(false);
    }
  }

  // "Run again" links arrive with ?product=Name: start at the batch.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const wanted = params.get('product');
    if (wanted) void pickProduct(wanted).then((ok) => ok && setStep(2));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function checkBody(withConfig: boolean) {
    return {
      config_id: withConfig && config ? config.id : null,
      quantity: validQuantity ? run.quantity : 1,
      serial_prefix: run.prefix,
      serial_start: Number.isInteger(run.start) ? run.start : 0,
      serial_digits: run.digits,
      product: productPayload(product),
      vendor_id: withConfig ? run.vendor : null,
    };
  }

  // Early warning on the last step, for example a vendor that has no approved press yet.
  useEffect(() => {
    if (step !== 3) return;
    let cancelled = false;
    api.post<JobCheckResult>('/api/brand/print-jobs/check', checkBody(true)).then(
      (result) => {
        if (!cancelled) setWarnings(result.warnings);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, run.vendor, config?.id]);

  function toBatch() {
    setTried((t) => ({ ...t, 1: true }));
    if (Object.keys(pickFields(clientProblems, PRODUCT_KEYS)).length) return;
    setStep(2);
  }

  async function toPrint() {
    setTried((t) => ({ ...t, 2: true }));
    if (Object.keys(pickFields(clientProblems, BATCH_KEYS)).length || batchProblem) return;
    setChecking(true);
    setStepError(null);
    try {
      const result = await api.post<JobCheckResult>('/api/brand/print-jobs/check', checkBody(false));
      setNextFree(result.next_serial_start);
      setServerProblems(result.problems);
      if (result.ok) setStep(3);
    } catch (err) {
      setStepError(errorText(err));
    } finally {
      setChecking(false);
    }
  }

  async function chooseFile(file: File) {
    setUploading(true);
    setUploadError(null);
    try {
      const form = new FormData();
      form.append('name', `${product.name.trim() || file.name.replace(/\.pdf$/i, '')} label`.slice(0, 120));
      form.append('file', file);
      const created = await api.postForm<ArtworkConfig>('/api/brand/artwork', form);
      applyConfig(created);
      configs.reload();
    } catch (err) {
      setUploadError(errorText(err));
    } finally {
      setUploading(false);
    }
  }

  useEffect(() => {
    setProofBytes(null);
  }, [placement, sheet, labelFormat]);

  const printProblem = !config
    ? 'Choose or upload the artwork first.'
    : (placementProblem(placement, config.pages, config.quiet_mm) ?? (sheet.enabled ? layout?.problem ?? null : null));

  async function showProof() {
    if (!config || printProblem) return;
    const bytes = await proof.run(async () => {
      const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${config.id}`, { placement, sheet });
      setConfig(updated);
      return api.bytes(`/api/brand/artwork/${config.id}/proof`, { label_format: labelFormat });
    });
    if (bytes) setProofBytes(bytes);
  }

  async function submit() {
    if (!config || printProblem) return;
    const made = await create.run(async () => {
      const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${config.id}`, { placement, sheet });
      setConfig(updated);
      const result = await api.post<JobCheckResult>('/api/brand/print-jobs/check', checkBody(true));
      setWarnings(result.warnings);
      if (!result.ok) {
        setServerProblems(result.problems);
        setNextFree(result.next_serial_start);
        return null;
      }
      const madeJob = await api.post<PrintJob>('/api/brand/print-jobs', {
        name: runName,
        config_id: config.id,
        quantity: run.quantity,
        serial_prefix: run.prefix,
        serial_start: run.start,
        serial_digits: run.digits,
        per_file: perFile,
        product: productPayload(product),
        vendor_id: run.vendor,
        due_on: run.due || null,
        label_format: labelFormat,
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
    if (!made) return;
    setJob(made.job);
    setSheetBytes(made.bytes);
    toast(`${formatNumber(made.job.quantity)} labels created`);
  }

  async function downloadAll() {
    if (!job) return;
    setDownloading('all');
    try {
      const saved = await api.downloadZips(`/api/brand/print-jobs/${job.id}/files.zip`, `${job.name}_files.zip`);
      toast(saved === 1 ? 'Print files downloaded' : `Print files downloaded in ${saved} zip files`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setDownloading(null);
    }
  }

  async function downloadOne(index: number) {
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

  async function anotherBatch() {
    if (!job) return;
    const name = job.product.name;
    setJob(null);
    setSheetBytes(null);
    setServerProblems([]);
    setTried({ 1: false, 2: false });
    if (await pickProduct(name)) setStep(2);
    else setStep(1);
    overview.reload();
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
              <button type="button" className="btn primary" disabled={downloading !== null} onClick={() => void downloadAll()}>
                {downloading === 'all' ? 'Preparing…' : 'Download all print files'}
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
            {job.vendor_name ? <p className="small">Offered to <b>{job.vendor_name}</b>. They see it in their dashboard.</p> : null}
            <details className="advanced">
              <summary>Download files one by one</summary>
              <div className="list small">
                {job.files.map((file) => (
                  <div key={file.index}>
                    <span className="mono">
                      {file.from_serial} → {file.to_serial}
                    </span>
                    <button type="button" className="btn small" disabled={downloading !== null} onClick={() => void downloadOne(file.index)}>
                      {downloading === file.index ? 'Preparing…' : 'Download'}
                    </button>
                  </div>
                ))}
              </div>
            </details>
            <div className="actions">
              <button type="button" className="btn" onClick={() => void anotherBatch()}>
                Another batch of this product
              </button>
              <Link className="btn" to="/brand/bulk">
                Back to bulk labels
              </Link>
            </div>
          </section>
        </div>
      </>
    );
  }

  const step1Errors = fieldErrors(PRODUCT_KEYS, tried[1]);
  const step2Errors = fieldErrors(BATCH_KEYS, tried[2]);
  const products = overview.data?.products ?? [];

  return (
    <>
      <PageHead title="New label run" description="Three short steps. Everything you printed before is remembered, so a repeat batch takes a minute." />
      <ol className="wizard-steps" aria-label="Steps">
        {STEPS.map((title, index) => {
          const n = (index + 1) as Step;
          return (
            <li key={title} className={n === step ? 'on' : n < step ? 'done' : undefined} aria-current={n === step ? 'step' : undefined}>
              <span className="n" aria-hidden="true">{n < step ? '✓' : n}</span>
              {title}
            </li>
          );
        })}
      </ol>

      {step === 1 ? (
        <section className="panel grid" style={{ gap: 14 }} aria-labelledby="s1-title">
          <header style={{ margin: 0 }}>
            <h3 id="s1-title">1. Which product?</h3>
            <span className="muted">Shown to shoppers after a genuine scan</span>
          </header>
          {overview.error ? <ErrorNote message={overview.error} onRetry={overview.reload} /> : null}
          {overview.loading && !overview.data ? <Loading /> : null}
          {products.length > 0 ? (
            <div className="grid" style={{ gap: 8 }}>
              <span className="small muted">Print another batch of a product you made before, or start a new one.</span>
              <div className="pick-grid">
                {products.map((p) => (
                  <button key={p.name} type="button" className="pick" aria-pressed={picked === p.name} disabled={loadingPick} onClick={() => void pickProduct(p.name)}>
                    <b>{p.name}</b>
                    <span>
                      {p.jobs} run{p.jobs === 1 ? '' : 's'}{p.last_batch ? ` · last batch ${p.last_batch}` : ''}
                    </span>
                  </button>
                ))}
                <button type="button" className="pick" aria-pressed={picked === null} disabled={loadingPick} onClick={() => void pickProduct(null)}>
                  <b>New product</b>
                  <span>Enter its details once</span>
                </button>
              </div>
            </div>
          ) : null}
          {pickError ? <p className="notice error" role="alert">{pickError}</p> : null}
          {loadingPick ? <Loading label="Loading the last run…" /> : null}
          <ProductFields idPrefix="run-product" part="product" legend="About the product" value={product} onChange={editProduct} errors={step1Errors} />
          <div className="wizard-nav">
            <div className="left">
              <button type="button" className="btn" onClick={() => navigate('/brand/bulk')}>Cancel</button>
            </div>
            <div className="right">
              <button type="button" className="btn primary" disabled={loadingPick} onClick={toBatch}>Next: batch</button>
            </div>
          </div>
        </section>
      ) : null}

      {step === 2 ? (
        <section className="panel grid" style={{ gap: 14 }} aria-labelledby="s2-title">
          <header style={{ margin: 0 }}>
            <h3 id="s2-title">2. This batch</h3>
            <span className="muted">{product.name}</span>
          </header>
          <ProductFields idPrefix="run-batch" part="batch" legend="Batch details" value={product} onChange={editProduct} errors={step2Errors} />
          {picked && shelfDays && !expiryTouched.current ? <p className="small muted">The expiry follows the manufactured date by the same {shelfDays} days as your last batch. Change it if this batch differs.</p> : null}
          <div className="inline">
            <div className="field">
              <label htmlFor="run-qty">How many labels?</label>
              <input id="run-qty" type="number" min={1} max={5000} inputMode="numeric" value={Number.isFinite(run.quantity) ? run.quantity : ''}
                     aria-invalid={tried[2] && !validQuantity ? true : undefined}
                     onChange={(e) => editRun({ quantity: e.target.valueAsNumber })} />
              {tried[2] && !validQuantity ? <span className="field-error" role="alert">Quantity must be between 1 and 5,000.</span> : <span className="hint">Up to 5,000 in one run. Each label gets its own code.</span>}
            </div>
            {isStaff ? (
              <div className="field">
                <label htmlFor="run-format">Label type</label>
                <select id="run-format" value={labelFormat} onChange={(e) => chooseFormat(e.target.value as LabelFormat)}>
                  {(Object.keys(FORMAT_NAMES) as LabelFormat[]).map((f) => (
                    <option key={f} value={f}>{FORMAT_NAMES[f]}</option>
                  ))}
                </select>
                <span className="hint">
                  {labelFormat === 'NH-C1'
                    ? 'Red, green and blue grids. Platform staff only, until the print and copy tests pass.'
                    : 'The older label. It has no colour grids.'}
                </span>
              </div>
            ) : null}
          </div>
          <p className="small muted">
            Serial numbers <span className="mono">{first} → {last}</span>, continuing after your last run.
          </p>
          <details className="advanced" open={Boolean(serverFor('serial_start') || serverFor('serial_digits') || (tried[2] && batchProblem && validQuantity))}>
            <summary>Advanced: serial numbers, labels per file, run name</summary>
            <div className="grid" style={{ gap: 12 }}>
              <div className="inline">
                <div className="field">
                  <label htmlFor="run-prefix">Serial prefix</label>
                  <input id="run-prefix" className="mono" maxLength={20} value={run.prefix} placeholder="e.g. FS-2609-" onChange={(e) => editRun({ prefix: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="run-start">First number</label>
                  <input id="run-start" type="number" min={0} value={Number.isFinite(run.start) ? run.start : ''}
                         aria-invalid={serverFor('serial_start') ? true : undefined}
                         onChange={(e) => editRun({ start: e.target.valueAsNumber })} />
                </div>
                <div className="field">
                  <label htmlFor="run-digits">Digits</label>
                  <select id="run-digits" value={run.digits} onChange={(e) => editRun({ digits: Number(e.target.value) })}>
                    {[3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="inline">
                <div className="field">
                  <label htmlFor="run-perfile">Labels per print file</label>
                  <select id="run-perfile" value={run.perFile ?? ''} onChange={(e) => editRun({ perFile: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Automatic (recommended)</option>
                    {[10, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="run-name">Run name</label>
                  <input id="run-name" maxLength={120} value={runName} placeholder="e.g. Face Serum 2609"
                         onChange={(e) => editRun({ name: e.target.value, nameTouched: true })} />
                </div>
              </div>
            </div>
          </details>
          {tried[2] && batchProblem ? <p className="notice error" role="alert">{batchProblem}</p> : null}
          {serverProblems.length > 0 ? (
            <div className="notice error" role="alert">
              <ul style={{ margin: 0, paddingLeft: 18 }}>
                {serverProblems.map((p) => (
                  <li key={`${p.field}-${p.message}`}>{p.message}</li>
                ))}
              </ul>
              {serverFor('serial_start') && nextFree !== null ? (
                <p style={{ margin: '8px 0 0' }}>
                  <button type="button" className="btn small" onClick={() => editRun({ start: nextFree })}>
                    Start at {nextFree} instead
                  </button>
                </p>
              ) : null}
            </div>
          ) : null}
          {stepError ? <p className="notice error" role="alert">{stepError}</p> : null}
          <div className="wizard-nav">
            <div className="left">
              <button type="button" className="btn" onClick={() => setStep(1)}>Back</button>
            </div>
            <div className="right">
              <button type="button" className="btn primary" disabled={checking} onClick={() => void toPrint()}>
                {checking ? 'Checking…' : 'Next: artwork and print'}
              </button>
            </div>
          </div>
        </section>
      ) : null}

      {step === 3 ? (
        <div className="stack">
          <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-art">
            <header style={{ margin: 0 }}>
              <h3 id="s3-art">3. Artwork</h3>
              <span className="muted">A print-ready PDF of one label</span>
            </header>
            {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
            <div className="inline" style={{ alignItems: 'flex-end' }}>
              <div className="field">
                <label htmlFor="run-existing">Artwork you uploaded before</label>
                <select id="run-existing" value={config?.id ?? ''}
                        onChange={(e) => applyConfig((configs.data ?? []).find((c) => c.id === Number(e.target.value)) ?? null)}>
                  <option value="">Choose…</option>
                  {(configs.data ?? []).map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} · {c.pages[0]?.width_mm} × {c.pages[0]?.height_mm} mm
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="run-file">or upload a new PDF</label>
                <input id="run-file" type="file" accept="application/pdf,.pdf" disabled={uploading}
                       onChange={(e) => {
                         const file = e.target.files?.[0];
                         e.target.value = '';
                         if (file) void chooseFile(file);
                       }} />
                <span className="hint">{uploading ? 'Uploading…' : 'It is saved, so next time you only pick it.'}</span>
              </div>
            </div>
            {uploadError ? <p className="notice error" role="alert">{uploadError}</p> : null}
            {configs.loading && !configs.data ? <Loading /> : null}
          </section>

          {config && page ? (
            <>
              <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-place">
                <header style={{ margin: 0 }}>
                  <h3 id="s3-place">Place the SecureCode</h3>
                  <span className="muted">Drag it, or type the position</span>
                </header>
                <div className="grid split">
                  <div className="artboard">
                    <PagePreview loadPdf={loadPdf} fileVersion={config.artwork_url} page={page} placement={placement}
                                 quietMm={config.quiet_mm}
                                 onMove={(x_mm, y_mm) => place({ x_mm, y_mm })}
                                 onBand={placement.seam ? (seam) => place({ seam }) : undefined} />
                  </div>
                  <div className="grid" style={{ gap: 10 }}>
                    <div className="inline">
                      <div className="field">
                        <label htmlFor="run-x">From left edge (mm)</label>
                        <input id="run-x" className="mono" type="number" min={0} step="any" value={Number.isFinite(placement.x_mm) ? placement.x_mm : ''}
                               onChange={(e) => place({ x_mm: e.target.valueAsNumber })} />
                      </div>
                      <div className="field">
                        <label htmlFor="run-y">From top edge (mm)</label>
                        <input id="run-y" className="mono" type="number" min={0} step="any" value={Number.isFinite(placement.y_mm) ? placement.y_mm : ''}
                               onChange={(e) => place({ y_mm: e.target.valueAsNumber })} />
                      </div>
                    </div>
                    <div className="inline">
                      <div className="field">
                        <label htmlFor="run-size">Pattern size</label>
                        <select id="run-size" value={placement.size_mm} onChange={(e) => place({ size_mm: Number(e.target.value) as PatternSize })}>
                          {([7.5, 15] as PatternSize[]).map((s) => (
                            <option key={s} value={s}>
                              {s} mm{s === 7.5 ? ' (recommended)' : ''} · {footprintMm(s, placement.white_backing, config.quiet_mm).toFixed(1)} mm block
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="field">
                        <label htmlFor="run-rot">Rotation</label>
                        <select id="run-rot" value={placement.rotation} onChange={(e) => place({ rotation: Number(e.target.value) as Rotation })}>
                          {[0, 90, 180, 270].map((r) => (
                            <option key={r} value={r}>{r}° clockwise</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <label className="check" htmlFor="run-white">
                      <input id="run-white" type="checkbox" checked={placement.white_backing}
                             onChange={(e) => place({ white_backing: e.target.checked })} />
                      <span>
                        Paper-white margin behind the code
                        <br />
                        <span className="small muted">Leave on unless your artwork already has a white patch there.</span>
                      </span>
                    </label>
                    {codeShare > 0.6 ? (
                      <p className="notice warn">
                        The code covers {Math.round(codeShare * 100)}% of the label's width. Check the proof — on a small label it can sit over your design.
                      </p>
                    ) : null}
                    <CodeExtras config={config} placement={placement} onChange={place} format={labelFormat} testAddress={overview.data?.qr_address_is_test} />
                  </div>
                </div>
                {printProblem ? <p className="notice error">{printProblem}</p> : null}
              </section>

              <SheetPanel config={config} value={sheet} onChange={setSheet} placement={placement} />

              <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-print">
                <header style={{ margin: 0 }}>
                  <h3 id="s3-print">Who prints it</h3>
                  <span className="muted">
                    {sheet.enabled && layout && layout.per_sheet
                      ? `${formatNumber(sheetsFor(run.quantity || 0, layout.per_sheet))} sheet(s) of ${layout.per_sheet}`
                      : 'One label per page'}
                  </span>
                </header>
                <div className="inline">
                  <VendorSelect id="run-vendor" value={run.vendor} disabled={!isBrandAdmin} onChange={(vendor) => editRun({ vendor })} />
                  <div className="field">
                    <label htmlFor="run-due">Due</label>
                    <input id="run-due" type="date" value={run.due} onChange={(e) => editRun({ due: e.target.value })} />
                  </div>
                </div>
                {!isBrandAdmin ? <p className="small muted">Only a brand admin can offer the run to a vendor. You can create it now and they assign it later.</p> : null}
                {warnings.map((w) => (
                  <p key={w} className="notice warn">{w}</p>
                ))}
              </section>

              <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-proof">
                <header style={{ margin: 0 }}>
                  <h3 id="s3-proof">Proof</h3>
                  <span className="muted">See the label before any code is created</span>
                </header>
                <div className="actions">
                  <button type="button" className="btn" disabled={proof.busy || Boolean(printProblem)} onClick={() => void showProof()}>
                    {proof.busy ? 'Preparing proof…' : proofBytes ? 'Refresh proof' : 'Show proof'}
                  </button>
                </div>
                {proof.error ? <p className="notice error" role="alert">{proof.error}</p> : null}
                <PdfPreview bytes={proofBytes} label="Proof of the label" maxWidth={420} />
              </section>
            </>
          ) : null}

          <section className="panel grid" style={{ gap: 10 }}>
            <div className="list small">
              <div>
                <span>Product</span>
                <b>{product.name} · batch {product.batch_no}</b>
              </div>
              {isStaff ? (
                <div>
                  <span>Label type</span>
                  <b>{FORMAT_NAMES[labelFormat]}</b>
                </div>
              ) : null}
              <div>
                <span>Labels</span>
                <Chip tone="neutral">{formatNumber(validQuantity ? run.quantity : 0)}</Chip>
              </div>
              <div>
                <span>Serials</span>
                <span className="mono">{first} → {last}</span>
              </div>
              <div>
                <span>Print files</span>
                <Chip tone="neutral">{validQuantity ? Math.ceil(run.quantity / perFile) : 0} × up to {perFile}</Chip>
              </div>
            </div>
            {serverProblems.length > 0 ? (
              <div className="notice error" role="alert">
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {serverProblems.map((p) => (
                    <li key={`${p.field}-${p.message}`}>{p.message}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {create.error ? <p className="notice error" role="alert">{create.error}</p> : null}
            <div className="wizard-nav">
              <div className="left">
                <button type="button" className="btn" disabled={create.busy} onClick={() => setStep(2)}>Back</button>
              </div>
              <div className="right">
                {printProblem ? <span className="small muted">{printProblem}</span> : null}
                <button type="button" className="btn primary" disabled={create.busy || Boolean(printProblem)} onClick={() => void submit()}>
                  {create.busy ? 'Creating labels…' : `Create ${validQuantity ? formatNumber(run.quantity) : ''} labels`}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}
    </>
  );
}
