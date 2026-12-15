import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import ProductFields, { emptyProduct, productPayload, productProblem } from '../../components/ProductFields';
import { Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { formatDate, formatDateTime, formatNumber, serialRange } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { ArtworkConfig, PrintJob, ProductDetails, TeamMember } from '../../lib/types';

function placementSummary(c: ArtworkConfig): string {
  const p = c.placement;
  return `Page ${p.page + 1} · x ${p.x_mm} · y ${p.y_mm} mm · ${p.size_mm} mm · ${p.rotation}°`;
}

function NewJob({ configs, initialConfig, onCancel }: { configs: ArtworkConfig[]; initialConfig: number | null; onCancel(): void }) {
  const api = useBrandApi();
  const navigate = useNavigate();
  const { isBrandAdmin, account, viewBrand } = useSession();
  const [name, setName] = useState('');
  const [configId, setConfigId] = useState<number>(initialConfig ?? configs[0]?.id ?? 0);
  const [quantity, setQuantity] = useState(100);
  const [prefix, setPrefix] = useState('');
  const [start, setStart] = useState(1);
  const [digits, setDigits] = useState(5);
  const [perFile, setPerFile] = useState(25);
  const [partner, setPartner] = useState('');
  const [due, setDue] = useState('');
  const [product, setProduct] = useState<ProductDetails>(() => emptyProduct(viewBrand?.name ?? account?.brand_name ?? ''));
  const create = useAction();
  const team = useLoad((signal) => (isBrandAdmin ? api.get<TeamMember[]>('/api/brand/team', undefined, signal) : Promise.resolve([])), [api, isBrandAdmin]);
  const partners = (team.data ?? []).filter((m) => m.role === 'partner');

  const validQuantity = Number.isInteger(quantity) && quantity >= 1 && quantity <= 5000;
  const [first, last] = serialRange(prefix, Number.isFinite(start) ? start : 0, digits, validQuantity ? quantity : 1);
  const files = validQuantity ? Math.ceil(quantity / perFile) : 0;
  const problem = !name.trim()
    ? 'Give the job a name.'
    : !configs.some((c) => c.id === configId)
      ? 'Choose the packaging artwork.'
      : !validQuantity
        ? 'Quantity must be between 1 and 5,000.'
        : !/^[A-Za-z0-9-]*$/.test(prefix)
          ? 'Serial prefixes can use letters, numbers and hyphens.'
          : String(start + quantity - 1).length > digits
            ? `Serials need more than ${digits} digits for this range. Increase the digits.`
            : productProblem(product);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const job = await create.run(() =>
      api.post<PrintJob>('/api/brand/print-jobs', {
        name: name.trim(),
        config_id: configId,
        quantity,
        serial_prefix: prefix,
        serial_start: start,
        serial_digits: digits,
        per_file: perFile,
        product: productPayload(product),
        partner_account_id: partner ? Number(partner) : null,
        due_on: due || null,
      }),
    );
    if (job) navigate(`/brand/bulk/jobs/${job.id}`);
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="new-job-title">
      <header style={{ margin: 0 }}>
        <h3 id="new-job-title">New print job</h3>
        <span className="muted">Each unit gets its own SecureCode and label record, so every printed code verifies</span>
      </header>
      <div className="inline">
        <div className="field">
          <label htmlFor="job-name">Job name</label>
          <input id="job-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="e.g. Face Serum carton, Sep run" />
        </div>
        <div className="field">
          <label htmlFor="job-config">Packaging artwork</label>
          <select id="job-config" value={configId} onChange={(e) => setConfigId(Number(e.target.value))}>
            {configs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor="job-qty">Quantity (units)</label>
          <input id="job-qty" type="number" min={1} max={5000} value={Number.isFinite(quantity) ? quantity : ''} onChange={(e) => setQuantity(e.target.valueAsNumber)} />
        </div>
        <div className="field">
          <label htmlFor="job-prefix">Serial prefix</label>
          <input id="job-prefix" className="mono" maxLength={20} value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="e.g. FS-2609-" />
        </div>
        <div className="field">
          <label htmlFor="job-start">First number</label>
          <input id="job-start" type="number" min={0} value={Number.isFinite(start) ? start : ''} onChange={(e) => setStart(e.target.valueAsNumber)} />
        </div>
        <div className="field">
          <label htmlFor="job-digits">Digits</label>
          <select id="job-digits" value={digits} onChange={(e) => setDigits(Number(e.target.value))}>
            {[3, 4, 5, 6, 7, 8].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor="job-per-file">Units per print file</label>
          <select id="job-per-file" value={perFile} onChange={(e) => setPerFile(Number(e.target.value))}>
            {[10, 25, 50, 100].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="job-partner">Printing partner</label>
          <select id="job-partner" value={partner} onChange={(e) => setPartner(e.target.value)} disabled={!isBrandAdmin}>
            <option value="">Not assigned</option>
            {partners.map((p) => (
              <option key={p.id} value={p.id}>
                {p.company || p.name || p.username}
              </option>
            ))}
          </select>
          {isBrandAdmin && team.data && partners.length === 0 ? (
            <span className="hint">
              Add a printing partner in <Link to="/brand/team">Team &amp; access</Link> to assign them.
            </span>
          ) : null}
        </div>
        <div className="field">
          <label htmlFor="job-due">Due</label>
          <input id="job-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </div>
      </div>
      <dl className="kv banner" style={{ margin: 0, display: 'grid' }}>
        <dt>Serials</dt>
        <dd className="mono">
          {first} → {last}
        </dd>
        <dt>Print files</dt>
        <dd>
          {files} PDF{files === 1 ? '' : 's'}, up to {perFile} units each
        </dd>
      </dl>
      <ProductFields idPrefix="job-product" value={product} onChange={setProduct} />
      {create.error ? (
        <p className="notice error" role="alert">
          {create.error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={create.busy || Boolean(problem)}>
          {create.busy ? 'Creating labels…' : `Create ${validQuantity ? formatNumber(quantity) : ''} labels`}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        {problem ? <span className="small muted">{problem}</span> : null}
      </div>
    </form>
  );
}

export default function Bulk() {
  const api = useBrandApi();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const configs = useLoad((signal) => api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal), [api]);
  const jobs = useLoad((signal) => api.get<PrintJob[]>('/api/brand/print-jobs', undefined, signal), [api]);
  const [uploadName, setUploadName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const upload = useAction();
  const newJobFor = params.get('newJob');
  const [showJob, setShowJob] = useState(Boolean(newJobFor));

  useEffect(() => {
    if (newJobFor) setShowJob(true);
  }, [newJobFor]);

  async function submitUpload(event: FormEvent) {
    event.preventDefault();
    if (!file) return;
    const form = new FormData();
    form.append('name', uploadName.trim());
    form.append('file', file);
    const created = await upload.run(() => api.postForm<ArtworkConfig>('/api/brand/artwork', form));
    if (created) navigate(`/brand/bulk/artwork/${created.id}`);
  }

  const configList = configs.data ?? [];

  return (
    <>
      <PageHead
        title="Bulk labels & artwork"
        description="Place the SecureCode on your packaging once, then every unit gets its own code in print-ready files."
        actions={
          <>
            <button type="button" className="btn" disabled={configList.length === 0} onClick={() => setShowJob((s) => !s)}>
              {showJob ? 'Close' : 'New print job from saved artwork'}
            </button>
            <Link className="btn primary" to="/brand/bulk/new">
              New label run
            </Link>
          </>
        }
      />
      <div className="steps" aria-label="How bulk labels work">
        <span className={configList.length ? 'done' : 'on'}>Upload packaging PDF</span>
        <span className={configList.length ? 'on' : undefined}>Place the SecureCode</span>
        <span className={(jobs.data ?? []).length ? 'done' : undefined}>Create print job</span>
        <span>Download print files</span>
      </div>
      <div className="stack">
        {showJob && configList.length > 0 ? (
          <NewJob
            configs={configList}
            initialConfig={newJobFor ? Number(newJobFor) : null}
            onCancel={() => {
              setShowJob(false);
              setParams({}, { replace: true });
            }}
          />
        ) : null}

        <section className="panel scroll" aria-labelledby="artwork-title">
          <header>
            <h3 id="artwork-title">Packaging artwork</h3>
            <span className="muted">PDF, up to 25 MB and 20 pages. Colours and sizes are never changed.</span>
          </header>
          <form className="inline" style={{ alignItems: 'flex-end', marginBottom: 12 }} onSubmit={submitUpload}>
            <div className="field">
              <label htmlFor="art-name">Name</label>
              <input id="art-name" value={uploadName} maxLength={120} onChange={(e) => setUploadName(e.target.value)} placeholder="e.g. Face Serum 30 ml carton v3" />
            </div>
            <div className="field">
              <label htmlFor="art-file">Artwork PDF</label>
              <input
                id="art-file"
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={(e) => {
                  const chosen = e.target.files?.[0] ?? null;
                  setFile(chosen);
                  if (chosen && !uploadName.trim()) setUploadName(chosen.name.replace(/\.pdf$/i, ''));
                }}
              />
            </div>
            <div className="field" style={{ flex: '0 0 auto' }}>
              <button type="submit" className="btn primary" disabled={upload.busy || !file || !uploadName.trim()}>
                {upload.busy ? 'Uploading…' : 'Upload and place code'}
              </button>
            </div>
          </form>
          {upload.error ? (
            <p className="notice error" role="alert" style={{ marginBottom: 12 }}>
              {upload.error}
            </p>
          ) : null}
          {configs.error ? <ErrorNote message={configs.error} onRetry={configs.reload} /> : null}
          {configs.loading && !configs.data ? <Loading /> : null}
          {configs.data && configList.length === 0 ? <Empty>No packaging artwork yet. Upload your print-ready PDF to start.</Empty> : null}
          {configList.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Artwork</th>
                  <th>Pages</th>
                  <th>SecureCode placement</th>
                  <th>Last change</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {configList.map((c) => (
                  <tr key={c.id} className="link" onClick={() => navigate(`/brand/bulk/artwork/${c.id}`)}>
                    <td>
                      <b>{c.name}</b>
                      <div className="small muted">{c.filename}</div>
                    </td>
                    <td className="num">{c.pages.length}</td>
                    <td className="mono">{placementSummary(c)}</td>
                    <td>
                      {formatDateTime(c.updated_at)}
                      <div className="small muted">{c.updated_by}</div>
                    </td>
                    <td>
                      <Link className="btn small" to={`/brand/bulk/artwork/${c.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <section className="panel scroll" aria-labelledby="jobs-title">
          <header>
            <h3 id="jobs-title">Print jobs</h3>
          </header>
          {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
          {jobs.loading && !jobs.data ? <Loading /> : null}
          {jobs.data && jobs.data.length === 0 ? <Empty>No print jobs yet.</Empty> : null}
          {jobs.data && jobs.data.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Job</th>
                  <th>Units</th>
                  <th>Serials</th>
                  <th>Printing partner</th>
                  <th>Due</th>
                  <th>Downloads</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {jobs.data.map((j) => (
                  <tr key={j.id} className="link" onClick={() => navigate(`/brand/bulk/jobs/${j.id}`)}>
                    <td>
                      <b>{j.name}</b>
                      <div className="small muted">{j.config_name}</div>
                    </td>
                    <td className="num">{formatNumber(j.quantity)}</td>
                    <td className="mono">
                      {j.first_serial} → {j.last_serial}
                    </td>
                    <td>{j.partner_name ?? <span className="muted">Not assigned</span>}</td>
                    <td>{formatDate(j.due_on)}</td>
                    <td className="num">
                      {j.downloads.length} of {j.files.length} files
                    </td>
                    <td>
                      <Link className="btn small" to={`/brand/bulk/jobs/${j.id}`} onClick={(e) => e.stopPropagation()}>
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>
      </div>
    </>
  );
}
