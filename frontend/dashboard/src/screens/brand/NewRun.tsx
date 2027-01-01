import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { PagePreview, footprintMm, placementProblem, withJoinedQr, withQrFor } from '../../components/ArtworkEditor';
import ConfirmDialog from '../../components/ConfirmDialog';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import PdfPreview from '../../components/PdfPreview';
import PlacementFields, { TestAddressNote, qrInWords } from '../../components/PlacementFields';
import ProductFields, { emptyProduct, productPayload, productProblems } from '../../components/ProductFields';
import SheetPanel from '../../components/SheetPanel';
import { DetailHeader, ErrorNote, Loading, useToast } from '../../components/ui';
import VendorSelect from '../../components/VendorSelect';
import { errorText } from '../../lib/api';
import { clearDraft, readDraft, saveDraft } from '../../lib/draft';
import { formatDate, formatNumber, plural, serialRange, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import { defaultSheet, sheetLayout, sheetsFor } from '../../lib/sheet';
import type { ArtworkConfig, JobCheckResult, LabelFormat, Placement, PrintJob, ProductDetails, RunDefaultsResponse, Sheet } from '../../lib/types';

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
/** With more products than this, a search box comes above them. */
const MANY_PRODUCTS = 9;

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
  vendorName: string | null;
  due: string;
}

/** The half-filled form, as it is kept in this browser tab. */
interface Draft {
  step: Step;
  picked: string | null;
  product: ProductDetails;
  shelfDays: number | null;
  expiryTouched: boolean;
  run: Run;
  format: LabelFormat;
  configId: number | null;
  placement: Placement;
  sheet: Sheet;
  /** The job its details were copied from. */
  from?: string | null;
}

const blankRun: Run = { name: '', nameTouched: false, quantity: 100, prefix: '', start: 1, digits: 5, perFile: null, vendor: null, vendorName: null, due: '' };
const firstPlacement: Placement = { page: 0, x_mm: 5, y_mm: 5, size_mm: 7.5, rotation: 0, white_backing: true };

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

export default function NewRun() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const { account, viewBrand, isBrandAdmin } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? '';
  const draftKey = `job.${account?.username ?? ''}.${viewBrand?.id ?? account?.brand_id ?? ''}`;
  // A link that names a product or an artwork starts from that; otherwise pick up what was left here.
  const [draft] = useState(() => (params.get('product') || params.get('job') || params.get('newJob') ? null : readDraft<Draft>(draftKey)));
  const [resumed, setResumed] = useState(draft !== null);

  const overview = useLoad((signal) => api.get<RunDefaultsResponse>('/api/brand/run-defaults', undefined, signal), [api]);
  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);

  const [step, setStep] = useState<Step>(draft?.step ?? 1);
  const [picked, setPicked] = useState<string | null>(draft?.picked ?? null);
  const [copiedFrom, setCopiedFrom] = useState<string | null>(draft?.from ?? null);
  /** Artwork named by the link that opened this page: it stays, whatever product is chosen. */
  const [linkedArt] = useState(() => Number(params.get('newJob')) || null);
  const [find, setFind] = useState('');
  const [loadingPick, setLoadingPick] = useState<string | null>(null);
  const [pickError, setPickError] = useState<string | null>(null);
  const [product, setProduct] = useState<ProductDetails>(() => draft?.product ?? emptyProduct(brandName));
  const [shelfDays, setShelfDays] = useState<number | null>(draft?.shelfDays ?? null);
  const expiryTouched = useRef(draft?.expiryTouched ?? false);
  const startTouched = useRef(draft !== null);
  const [run, setRun] = useState<Run>(draft?.run ?? blankRun);
  // Colour-matrix labels are still being tested: only platform staff can make them, and for staff they
  // are what a job makes unless classic is chosen.
  const isStaff = account?.role === 'godmode';
  const [staffFormat, setStaffFormat] = useState<LabelFormat>(draft?.format ?? 'NH-C1');
  const labelFormat: LabelFormat = isStaff ? staffFormat : 'classic';
  const [tried, setTried] = useState<Record<Step, boolean>>({ 1: false, 2: false, 3: false });
  const [serverProblems, setServerProblems] = useState<{ field: string; message: string }[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [nextFree, setNextFree] = useState<number | null>(null);
  const [more, setMore] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const stepsRef = useRef<HTMLOListElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const [wantConfig, setWantConfig] = useState<number | null>(() => {
    const id = Number(params.get('newJob')) || draft?.configId || 0;
    return Number.isInteger(id) && id > 0 ? id : null;
  });
  const [config, setConfig] = useState<ArtworkConfig | null>(null);
  const [placement, setPlacement] = useState<Placement>(draft?.placement ?? firstPlacement);
  const [sheet, setSheet] = useState<Sheet>(draft?.sheet ?? defaultSheet());
  /** Artwork used before opens with its position already set, so its fields stay folded until asked for. */
  const [adjusting, setAdjusting] = useState(false);
  const [proofBytes, setProofBytes] = useState<ArrayBuffer | null>(null);
  const check = useAction();
  const upload = useAction();
  const proof = useAction();
  const create = useAction();

  const loadPdf = useMemo(() => (config ? () => api.bytes(`/api/brand/artwork/${config.id}/file`) : async () => new ArrayBuffer(0)), [api, config]);
  const page = config?.pages[placement.page] ?? config?.pages[0];
  const layout = config && page ? sheetLayout(sheet, page, placement, config.quiet_mm) : null;
  const perSheet = sheet.enabled && layout ? layout.per_sheet : 1;
  const codeShare = page ? footprintMm(placement.size_mm, placement.white_backing, config?.quiet_mm ?? 1) / page.width_mm : 0;
  const perFile = run.perFile ?? autoPerFile(perSheet);

  const autoName = `${product.name.trim()} ${product.batch_no.trim()}`.trim().slice(0, 120);
  const jobName = run.nameTouched ? run.name : autoName;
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

  const today = todayIso();
  const expired = Boolean(product.expiry_date) && product.expiry_date < today;
  const late = Boolean(run.due) && run.due < today;
  const quantityProblem = validQuantity ? null : 'Quantity must be between 1 and 5,000.';
  const prefixProblem = /^[A-Za-z0-9-]*$/.test(run.prefix) ? null : 'Use letters, numbers and hyphens only.';
  const startProblem = !Number.isInteger(run.start) || run.start < 0
    ? 'Enter the first serial number.'
    : validQuantity && String(run.start + run.quantity - 1).length > run.digits
      ? `${plural(run.quantity, 'label')} starting at ${run.start} need more than ${run.digits} digits. Choose more digits or a lower start.`
      : null;

  // Whatever has been typed is kept for this tab, so leaving the page or being signed out loses nothing.
  const typed = step > 1 || picked !== null || Boolean(product.name.trim() || product.description.trim() || product.volume?.trim() || product.mrp?.trim());
  const keep: Draft = { step, picked, product, shelfDays, expiryTouched: expiryTouched.current, run, format: staffFormat, configId: config?.id ?? wantConfig, placement, sheet, from: copiedFrom };
  const keepText = JSON.stringify(keep);
  useEffect(() => {
    if (typed) saveDraft(draftKey, JSON.parse(keepText));
  }, [typed, draftKey, keepText]);

  // Each step opens at its top, and a screen reader hears its title.
  const stepShown = useRef(step);
  useEffect(() => {
    if (stepShown.current === step) return;
    stepShown.current = step;
    stepsRef.current?.scrollIntoView?.({ block: 'start' });
    titleRef.current?.focus({ preventScroll: true });
  }, [step]);

  function editProduct(next: ProductDetails) {
    setServerProblems([]);
    check.setError(null);
    // The expiry follows the manufactured date, by the shelf life of the last batch, until it is typed by hand.
    if (next.expiry_date !== product.expiry_date) expiryTouched.current = true;
    if (next.mfg_date !== product.mfg_date && !expiryTouched.current && shelfDays) next = { ...next, expiry_date: addDays(next.mfg_date, shelfDays) };
    setProduct(next);
  }

  function editRun(patch: Partial<Run>) {
    setServerProblems([]);
    check.setError(null);
    if (patch.start !== undefined) startTouched.current = true;
    setRun((current) => ({ ...current, ...patch }));
  }

  // The next free number for a new product, as soon as the list of earlier jobs is known.
  useEffect(() => {
    if (picked === null && overview.data && !startTouched.current) setRun((r) => ({ ...r, start: overview.data?.next_serial_start ?? r.start }));
  }, [picked, overview.data]);

  function applyConfig(found: ArtworkConfig | null, fresh = false) {
    setConfig(found);
    setProofBytes(null);
    setAdjusting(fresh);
    if (!found) return;
    const on = found.pages[found.placement.page] ?? found.pages[0];
    setPlacement(on ? withQrFor(labelFormat, found.placement, on, found.quiet_mm) : found.placement);
    setSheet(found.sheet ?? defaultSheet());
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

  // Artwork chosen by the link (?newJob=), remembered from the last job of the product, or from the kept form.
  useEffect(() => {
    if (wantConfig === null || !configs.data) return;
    const found = configs.data.find((c) => c.id === wantConfig);
    if (found) {
      applyConfig(found);
      if (resumed && draft?.configId === found.id) {
        setPlacement(draft.placement);
        setSheet(draft.sheet);
      }
    }
    setWantConfig(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantConfig, configs.data]);

  function startOver() {
    clearDraft(draftKey);
    setResumed(false);
    setPicked(null);
    setCopiedFrom(null);
    setShelfDays(null);
    expiryTouched.current = false;
    startTouched.current = false;
    setProduct(emptyProduct(brandName));
    setRun({ ...blankRun, start: overview.data?.next_serial_start ?? 1 });
    setStaffFormat('NH-C1');
    applyConfig(null);
    setPlacement(firstPlacement);
    setSheet(defaultSheet());
    setTried({ 1: false, 2: false, 3: false });
    setServerProblems([]);
    setPickError(null);
    setMore(false);
    setStep(1);
  }

  /** Start from an earlier job: the newest one of a product, or exactly the job that was asked for. */
  async function pickProduct(name: string, jobId?: number) {
    setPickError(null);
    setLoadingPick(name);
    try {
      const found = await api.get<RunDefaultsResponse>('/api/brand/run-defaults', jobId ? { job_id: jobId } : { product: name });
      const d = found.defaults;
      if (!d) {
        setPickError(`${jobId ? 'That print job' : `The last print job of ${name}`} could not be found. Enter its details below instead.`);
        return;
      }
      setResumed(false);
      setPicked(d.product.name || name);
      setCopiedFrom(d.job_name ?? null);
      setShelfDays(d.shelf_days);
      expiryTouched.current = false;
      setTried({ 1: false, 2: false, 3: false });
      setServerProblems([]);
      setMore(false);
      // Everything about the product carries over; the batch is new.
      setProduct({ ...emptyProduct(brandName), ...d.product, batch_no: '', mfg_date: '', expiry_date: '' });
      setRun({
        ...blankRun,
        quantity: d.quantity,
        prefix: d.serial_prefix,
        digits: d.serial_digits,
        start: d.serial_start,
        vendor: isBrandAdmin ? d.vendor_id : null,
        vendorName: isBrandAdmin ? d.vendor_name : null,
      });
      if (linkedArt ?? d.config_id) setWantConfig(linkedArt ?? d.config_id);
      setStep(2);
    } catch (err) {
      setPickError(errorText(err));
    } finally {
      setLoadingPick(null);
    }
  }

  // "Print again" links arrive with ?product=Name: start at the batch. The name then leaves the address,
  // so refreshing the page brings back what was typed instead of starting over.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const wanted = params.get('product');
    const wantedJob = Number(params.get('job'));
    if (wantedJob > 0) void pickProduct('', wantedJob).then(() => setParams({}, { replace: true }));
    else if (wanted) void pickProduct(wanted).then(() => setParams({}, { replace: true }));
    else if (params.get('newJob')) setParams({}, { replace: true });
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
      ...(withConfig && config ? { placement, sheet } : {}),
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

  function toBatch(event: FormEvent) {
    event.preventDefault();
    setTried((t) => ({ ...t, 1: true }));
    if (Object.keys(pickFields(clientProblems, PRODUCT_KEYS)).length) return showFirstProblem(formRef.current);
    setStep(2);
  }

  async function toPrint(event: FormEvent) {
    event.preventDefault();
    setTried((t) => ({ ...t, 2: true }));
    // The serial numbers are folded away: open them when that is where the problem is.
    if (prefixProblem || startProblem) setMore(true);
    if (Object.keys(pickFields(clientProblems, BATCH_KEYS)).length || quantityProblem || prefixProblem || startProblem) return showFirstProblem(formRef.current);
    const result = await check.run(() => api.post<JobCheckResult>('/api/brand/print-jobs/check', checkBody(false)));
    if (!result) return;
    setNextFree(result.next_serial_start);
    setServerProblems(result.problems);
    if (result.problems.some((p) => p.field.startsWith('serial_'))) setMore(true);
    if (result.ok) setStep(3);
  }

  async function chooseFile(file: File) {
    const created = await upload.run(() => {
      const form = new FormData();
      form.append('name', `${product.name.trim() || file.name.replace(/\.pdf$/i, '')} label`.slice(0, 120));
      form.append('file', file);
      return api.postForm<ArtworkConfig>('/api/brand/artwork', form);
    });
    if (!created) return;
    applyConfig(created, true);
    configs.reload();
  }

  useEffect(() => setProofBytes(null), [placement, sheet, labelFormat]);

  const printProblem = !config
    ? 'Choose or upload the artwork first.'
    : (placementProblem(placement, config.pages, config.quiet_mm) ?? (sheet.enabled ? (layout?.problem ?? null) : null));
  // Something doesn't fit: show the fields that put it right.
  useEffect(() => {
    if (config && printProblem) setAdjusting(true);
  }, [config, printProblem]);

  async function showProof() {
    if (!config || printProblem) return;
    // Only looked at, nothing is saved: the artwork other jobs start from stays as it is.
    const bytes = await proof.run(() => api.postForBytes(`/api/brand/artwork/${config.id}/proof`, { placement, sheet, label_format: labelFormat }));
    if (bytes) setProofBytes(bytes);
  }

  async function submit() {
    setTried((t) => ({ ...t, 3: true }));
    if (!config || printProblem) return;
    const job = await create.run(async () => {
      const result = await api.post<JobCheckResult>('/api/brand/print-jobs/check', checkBody(true));
      setWarnings(result.warnings);
      setServerProblems(result.problems);
      setNextFree(result.next_serial_start);
      if (!result.ok) return null;
      return api.post<PrintJob>('/api/brand/print-jobs', {
        name: jobName,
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
        placement,
        sheet,
      });
    });
    if (!job) return;
    clearDraft(draftKey);
    toast(`${plural(job.quantity, 'label')} created${job.vendor_name ? ` and offered to ${job.vendor_name}` : ''}`);
    // The job's own page has the first sheet and the print files, and says what happens next.
    navigate(`/brand/bulk/jobs/${job.id}`, { replace: true, state: { created: true } });
  }

  function cancel() {
    if (typed) setCancelling(true);
    else navigate('/brand/bulk');
  }

  const products = overview.data?.products ?? [];
  const needle = find.trim().toLowerCase();
  const listed = needle ? products.filter((p) => p.name.toLowerCase().includes(needle)) : products;
  const artworks = configs.data ?? [];
  // Problems that already stand under their own field aren't said twice.
  const others = serverProblems.filter((p) => !(step === 2 && BATCH_KEYS.some((key) => p.field === `product.${key}`)));
  const serverNote =
    others.length > 0 ? (
      <div className="notice error grid" style={{ gap: 8, justifyItems: 'start' }} role="alert">
        {others.map((p) => (
          <p key={`${p.field}-${p.message}`}>{p.message}</p>
        ))}
        {serverFor('serial_start') && nextFree !== null ? (
          <button
            type="button"
            className="btn small"
            onClick={() => {
              editRun({ start: nextFree });
              setStep(2);
            }}
          >
            Start at {nextFree} instead
          </button>
        ) : null}
        {others.some((p) => PRODUCT_KEYS.some((key) => p.field === `product.${key}`)) ? (
          <button type="button" className="btn small" onClick={() => setStep(1)}>
            Change the product details
          </button>
        ) : null}
      </div>
    ) : null;

  return (
    <>
      <DetailHeader
        back="Print jobs & artwork"
        backTo="/brand/bulk"
        title="New print job"
        meta="Three short steps. You need the product's details, the batch with its dates, and a print-ready PDF of one label."
      />
      <ol className="wizard-steps" aria-label="Steps" ref={stepsRef}>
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
      {resumed ? (
        <div className="banner">
          <span>You started this print job earlier, and it is back as you left it.</span>
          <button type="button" className="btn small" onClick={startOver}>
            Start again
          </button>
        </div>
      ) : null}

      {step === 1 ? (
        <div className="stack">
          {linkedArt && config ? (
            <p className="notice">
              This print job uses the artwork <b>{config.name}</b>.
            </p>
          ) : null}
          {overview.error ? <ErrorNote message={overview.error} onRetry={overview.reload} /> : null}
          {overview.loading && !overview.data ? <Loading /> : null}
          {products.length > 0 ? (
            <section className="panel grid" style={{ gap: 12 }} aria-labelledby="again-title">
              <header style={{ margin: 0 }}>
                <h3 id="again-title">Print a product again</h3>
                <span className="muted">Its details, artwork and vendor carry over</span>
              </header>
              {products.length > MANY_PRODUCTS ? (
                <div className="filters" style={{ margin: 0 }}>
                  <input className="grow" type="search" aria-label="Find a product" placeholder="Find a product" value={find} onChange={(e) => setFind(e.target.value)} />
                </div>
              ) : null}
              <div className="pick-grid">
                {listed.map((p) => (
                  <button key={p.name} type="button" className="pick" aria-pressed={picked === p.name} disabled={loadingPick !== null} onClick={() => void pickProduct(p.name)}>
                    <b>{p.name}</b>
                    <span>{loadingPick === p.name ? 'Opening…' : `${plural(p.jobs, 'print job')}${p.last_batch ? ` · last batch ${p.last_batch}` : ''}`}</span>
                  </button>
                ))}
                {picked !== null ? (
                  <button type="button" className="pick" disabled={loadingPick !== null} onClick={startOver}>
                    <b>New product</b>
                    <span>Enter its details once</span>
                  </button>
                ) : null}
              </div>
              {listed.length === 0 ? <p className="small muted">No product has “{find.trim()}” in its name.</p> : null}
            </section>
          ) : null}
          <FormError message={pickError} />
          <form className="panel grid" style={{ gap: 14 }} ref={formRef} onSubmit={toBatch} aria-labelledby="s1-title" noValidate>
            <header style={{ margin: 0 }}>
              <h3 id="s1-title" ref={titleRef} tabIndex={-1}>
                1. {picked ? `Details of ${picked}` : products.length > 0 ? 'Or a new product' : 'Which product?'}
              </h3>
              <span className="muted">Shoppers see these details after a scan that matches</span>
            </header>
            <ProductFields idPrefix="run-product" part="product" legend="About the product" value={product} onChange={editProduct} errors={fieldErrors(PRODUCT_KEYS, tried[1])} />
            <div className="wizard-nav">
              <div className="left">
                <button type="button" className="btn" onClick={cancel}>Cancel</button>
              </div>
              <div className="right">
                <button type="submit" className="btn primary" disabled={loadingPick !== null}>Next: batch</button>
              </div>
            </div>
          </form>
        </div>
      ) : null}

      {step === 2 ? (
        <form className="panel grid" style={{ gap: 14 }} ref={formRef} onSubmit={(e) => void toPrint(e)} aria-labelledby="s2-title" noValidate>
          <header style={{ margin: 0 }}>
            <h3 id="s2-title" ref={titleRef} tabIndex={-1}>2. This batch</h3>
            <span className="muted">
              {product.name}
              {copiedFrom ? `, copied from ${copiedFrom}` : ''} ·{' '}
              <button type="button" className="link-btn" onClick={() => setStep(1)}>
                Change its details
              </button>
            </span>
          </header>
          <ProductFields idPrefix="run-batch" part="batch" legend="Batch details" value={product} onChange={editProduct} errors={fieldErrors(BATCH_KEYS, tried[2])} />
          {expired ? <p className="notice warn">This expiry date has already passed. Is the year right?</p> : null}
          {picked && shelfDays && !expiryTouched.current ? <p className="small muted">The expiry follows the manufactured date by the same {formatNumber(shelfDays)} days as your last batch. Change it if this batch differs.</p> : null}
          <div className="inline">
            <Field id="run-qty" label="How many labels?" error={tried[2] && quantityProblem} hint="Up to 5,000 in one print job. For more, make a second one; the numbers go on by themselves.">
              <input type="number" min={1} max={5000} inputMode="numeric" value={Number.isFinite(run.quantity) ? run.quantity : ''} onChange={(e) => editRun({ quantity: e.target.valueAsNumber })} />
            </Field>
            {isStaff ? (
              <Field
                id="run-format"
                label="Label type"
                hint={labelFormat === 'NH-C1' ? 'Red, green and blue grids. Platform staff only, until the print and copy tests pass.' : 'The older label. It has no colour grids.'}
              >
                <select value={labelFormat} onChange={(e) => chooseFormat(e.target.value as LabelFormat)}>
                  {(Object.keys(FORMAT_NAMES) as LabelFormat[]).map((f) => (
                    <option key={f} value={f}>{FORMAT_NAMES[f]}</option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          <p className="small muted">
            {validQuantity ? (
              <>
                Serial numbers <span className="mono">{first} → {last}</span>. You can change them under Advanced.
              </>
            ) : (
              'The serial numbers follow from how many labels you make.'
            )}
          </p>
          {/* Stays as the person left it: closing it while they type in it would take the field away. */}
          <details className="advanced" open={more} onToggle={(e) => setMore(e.currentTarget.open)}>
            <summary>Advanced: serial numbers, labels per file, job name</summary>
            <div className="grid" style={{ gap: 12 }}>
              <div className="inline">
                <Field id="run-prefix" label="Serial prefix" optional error={prefixProblem}>
                  <input className="mono" maxLength={20} value={run.prefix} placeholder="e.g. FS-2609-" onChange={(e) => editRun({ prefix: e.target.value })} />
                </Field>
                <Field id="run-start" label="First number" error={tried[2] && (startProblem ?? serverFor('serial_digits') ?? (serverFor('serial_start') ? 'Some of these numbers are taken.' : null))}>
                  <input type="number" min={0} value={Number.isFinite(run.start) ? run.start : ''} onChange={(e) => editRun({ start: e.target.valueAsNumber })} />
                </Field>
                <Field id="run-digits" label="Digits">
                  <select value={run.digits} onChange={(e) => editRun({ digits: Number(e.target.value) })}>
                    {[3, 4, 5, 6, 7, 8].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="inline">
                <Field id="run-perfile" label="Labels per print file">
                  <select value={run.perFile ?? ''} onChange={(e) => editRun({ perFile: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Automatic (recommended)</option>
                    {[10, 25, 50, 100].map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </Field>
                <Field id="run-name" label="Job name">
                  <input maxLength={120} value={jobName} placeholder="e.g. Face Serum 2609" onChange={(e) => editRun({ name: e.target.value, nameTouched: true })} />
                </Field>
              </div>
            </div>
          </details>
          {serverNote}
          <FormError message={check.error} />
          <div className="wizard-nav">
            <div className="left">
              <button type="button" className="btn" onClick={() => setStep(1)}>Back</button>
              <button type="button" className="btn" onClick={cancel}>Cancel</button>
            </div>
            <div className="right">
              <button type="submit" className="btn primary" disabled={check.busy}>
                {check.busy ? 'Checking…' : 'Next: artwork and print'}
              </button>
            </div>
          </div>
        </form>
      ) : null}

      {step === 3 ? (
        <div className="stack">
          <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-art">
            <header style={{ margin: 0 }}>
              <h3 id="s3-art" ref={titleRef} tabIndex={-1}>3. Artwork</h3>
              <span className="muted">A print-ready PDF of one label</span>
            </header>
            {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
            {configs.loading && !configs.data ? <Loading /> : null}
            <div className="inline">
              {artworks.length > 0 ? (
                <Field id="run-existing" label="Artwork you uploaded before" error={tried[3] && !config && 'Choose the artwork, or upload it.'}>
                  <select value={config?.id ?? ''} onChange={(e) => applyConfig(artworks.find((c) => c.id === Number(e.target.value)) ?? null)}>
                    <option value="">Choose…</option>
                    {artworks.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} · {c.pages[0]?.width_mm} × {c.pages[0]?.height_mm} mm · {c.filename}
                      </option>
                    ))}
                  </select>
                </Field>
              ) : null}
              <Field
                id="run-file"
                label={artworks.length > 0 ? 'or upload a new PDF' : 'Upload the PDF'}
                error={tried[3] && !config && configs.data?.length === 0 && 'Upload the artwork first.'}
                hint={upload.busy ? 'Uploading…' : 'It is saved, so next time you only pick it.'}
              >
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  disabled={upload.busy}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (file) void chooseFile(file);
                  }}
                />
              </Field>
            </div>
            <FormError message={upload.error} />
            {config && config.pages.length > 1 ? (
              <p className="notice warn">
                This PDF has {config.pages.length} pages. All {config.pages.length} print for every label, and only page {placement.page + 1} carries the code. If you don't want that, upload a PDF with just the label page.
              </p>
            ) : null}
          </section>

          {config && page ? (
            <>
              <section className="panel" aria-labelledby="s3-place">
                <header>
                  <h3 id="s3-place">Place the SecureCode</h3>
                  <span className="muted">Drag it on the label{adjusting ? ', or type the position' : ''}</span>
                </header>
                <div className="grid split">
                  <div className="artboard">
                    <PagePreview
                      loadPdf={loadPdf}
                      fileVersion={config.artwork_url}
                      page={page}
                      placement={placement}
                      quietMm={config.quiet_mm}
                      onMove={(x_mm, y_mm) => place({ x_mm, y_mm })}
                      onBand={placement.seam ? (seam) => place({ seam }) : undefined}
                    />
                  </div>
                  <div className="grid" style={{ gap: 12 }}>
                    {adjusting ? (
                      <PlacementFields config={config} placement={placement} format={labelFormat} testAddress={overview.data?.qr_address_is_test} onChange={place} />
                    ) : (
                      <dl className="kv">
                        <dt>Position</dt>
                        <dd>
                          {placement.x_mm} mm from the left, {placement.y_mm} mm from the top
                        </dd>
                        <dt>SecureCode size</dt>
                        <dd>
                          {placement.size_mm} mm{placement.rotation ? `, turned ${placement.rotation}°` : ''}
                        </dd>
                        <dt>QR for shoppers</dt>
                        <dd>{qrInWords(placement)}</dd>
                        {placement.seam ? (
                          <>
                            <dt>Seal band</dt>
                            <dd>
                              {placement.seam.width_mm} × {placement.seam.height_mm} mm
                            </dd>
                          </>
                        ) : null}
                        <dt>Sheet</dt>
                        <dd>{sheet.enabled && layout ? `${layout.columns} × ${layout.rows} labels on ${sheet.paper}` : config.pages.length > 1 ? `${config.pages.length} pages for every label` : 'One label per page'}</dd>
                      </dl>
                    )}
                    {!adjusting && overview.data?.qr_address_is_test ? <TestAddressNote placement={placement} /> : null}
                    {codeShare > 0.6 ? (
                      <p className="notice warn">The code covers {Math.round(codeShare * 100)}% of the label's width, so it can sit over your design. Look at the proof first.</p>
                    ) : null}
                    {printProblem ? <p className="notice error">{printProblem}</p> : null}
                    <FormError message={proof.error} />
                    <div className="actions">
                      {adjusting ? null : (
                        <button type="button" className="btn" onClick={() => setAdjusting(true)}>
                          Change position, QR or sheet
                        </button>
                      )}
                      <button type="button" className="btn" disabled={proof.busy || Boolean(printProblem)} onClick={() => void showProof()}>
                        {proof.busy ? 'Preparing proof…' : proofBytes ? 'Refresh proof' : 'Show proof'}
                      </button>
                    </div>
                    <p className="small muted">A proof shows the label with a sample code, before any label is created.</p>
                  </div>
                </div>
                {proofBytes ? (
                  <div style={{ marginTop: 16 }}>
                    <PdfPreview bytes={proofBytes} label="Proof of the label" maxWidth={420} />
                  </div>
                ) : null}
              </section>
              {adjusting ? <SheetPanel config={config} value={sheet} onChange={setSheet} placement={placement} /> : null}
            </>
          ) : null}

          <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-print">
            <header style={{ margin: 0 }}>
              <h3 id="s3-print">Who prints it</h3>
            </header>
            {isBrandAdmin ? (
              <div className="inline">
                <VendorSelect id="run-vendor" value={run.vendor} current={{ id: run.vendor, name: run.vendorName }} onChange={(vendor, vendorName) => editRun({ vendor, vendorName })} />
                <Field id="run-due" label="Due date" optional>
                  <input type="date" value={run.due} onChange={(e) => editRun({ due: e.target.value })} />
                </Field>
              </div>
            ) : (
              <p className="small muted">You can create the labels now. A brand admin then offers the job to a printing vendor.</p>
            )}
            {late ? <p className="notice warn">This due date has already passed.</p> : null}
            {warnings.map((w) => (
              <p key={w} className="notice warn">{w}</p>
            ))}
          </section>

          <section className="panel grid" style={{ gap: 12 }} aria-labelledby="s3-create">
            <header style={{ margin: 0 }}>
              <h3 id="s3-create">Ready to create</h3>
            </header>
            <dl className="kv">
              <dt>Product</dt>
              <dd>
                {product.name}
                {product.volume ? `, ${product.volume}` : ''}
              </dd>
              <dt>Batch</dt>
              <dd>
                {product.batch_no} · made {formatDate(product.mfg_date)} · expires {formatDate(product.expiry_date)}
                {expired ? <div className="notice warn" style={{ marginTop: 6 }}>This expiry date has already passed.</div> : null}
              </dd>
              <dt>Artwork</dt>
              <dd>{config ? config.name : <span className="muted">Not chosen yet</span>}</dd>
              {isStaff ? (
                <>
                  <dt>Label type</dt>
                  <dd>{FORMAT_NAMES[labelFormat]}</dd>
                </>
              ) : null}
              <dt>Labels</dt>
              <dd>
                {formatNumber(validQuantity ? run.quantity : 0)} · <span className="mono">{first} → {last}</span>
              </dd>
              <dt>Print files</dt>
              <dd>
                {plural(validQuantity ? Math.ceil(run.quantity / perFile) : 0, 'PDF')}
                {sheet.enabled && perSheet > 0 && validQuantity ? ` · ${plural(sheetsFor(run.quantity, perSheet), 'sheet')} of ${sheet.paper}` : ''}
              </dd>
              <dt>Printing</dt>
              <dd>{run.vendor ? `Offered to ${run.vendorName ?? 'your vendor'} as soon as you create the labels` : isBrandAdmin ? 'No vendor: print them yourself, or choose a vendor later' : 'A brand admin chooses who prints them'}</dd>
              {run.due ? (
                <>
                  <dt>Due</dt>
                  <dd>{formatDate(run.due)}</dd>
                </>
              ) : null}
            </dl>
            <p className="small muted">The product, the batch, its dates and the serial numbers can't be changed after this.</p>
            {serverNote}
            <FormError message={create.error ?? (tried[3] ? printProblem : null)} />
            <div className="wizard-nav">
              <div className="left">
                <button type="button" className="btn" disabled={create.busy} onClick={() => setStep(2)}>Back</button>
                <button type="button" className="btn" disabled={create.busy} onClick={cancel}>Cancel</button>
              </div>
              <div className="right">
                <button type="button" className="btn primary" disabled={create.busy} onClick={() => void submit()}>
                  {create.busy ? 'Creating labels…' : `Create ${plural(validQuantity ? run.quantity : 0, 'label')}${run.vendor ? ` and offer them to ${run.vendorName ?? 'the vendor'}` : ''}`}
                </button>
              </div>
            </div>
          </section>
        </div>
      ) : null}

      {cancelling ? (
        <ConfirmDialog
          title="Throw this print job away?"
          confirmLabel="Throw it away"
          cancelLabel="Keep editing"
          danger
          onCancel={() => setCancelling(false)}
          onConfirm={() => {
            clearDraft(draftKey);
            navigate('/brand/bulk');
          }}
        >
          <p>What you typed is deleted. No labels have been created yet.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
