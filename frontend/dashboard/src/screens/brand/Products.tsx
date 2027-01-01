import { useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import ProductFields, { emptyProduct, productPayload, productProblems } from '../../components/ProductFields';
import RowMenu from '../../components/RowMenu';
import { labelForShoppers } from '../../components/LabelActions';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatMonthYear, formatNumber, formatShortDateTime, plural } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { LabelRow, ProductDetails, ProductGroup } from '../../lib/types';
import { leaveSafely, useUnsaved } from '../../lib/unsaved';

const SHOW = 50;

const FILES = {
  label: { kind: 'label-pdf', label: 'Label PDF', ext: 'pdf' },
  codePdf: { kind: 'pattern-matrix-pdf', label: 'Pattern + Matrix PDF', ext: 'pdf' },
  codePng: { kind: 'pattern-matrix-png', label: 'Pattern + Matrix PNG', ext: 'png' },
} as const;
type LabelFile = (typeof FILES)[keyof typeof FILES];

/** One label at a time, for a sample or a small need. Bigger numbers go through a print job. */
function NewLabel({ brandName, onCreated, onCancel }: { brandName: string; onCreated(serial: string, product: string): void; onCancel(): void }) {
  const api = useBrandApi();
  const [serial, setSerial] = useState('');
  const [details, setDetails] = useState<ProductDetails>(() => emptyProduct(brandName));
  const [tried, setTried] = useState(false);
  const create = useAction();
  useUnsaved(Boolean(serial.trim() || details.name.trim() || details.batch_no.trim() || details.description.trim()));

  const problems = productProblems(details);
  const noSerial = serial.trim() ? null : 'Enter a serial number for the label.';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (noSerial || Object.keys(problems).length) return showFirstProblem(event.currentTarget);
    const created = await create.run(() =>
      api.post<{ serial_number: string }>('/api/brand/labels', { serial_number: serial.trim(), label: details.name.trim(), product: productPayload(details) }),
    );
    if (created) onCreated(created.serial_number, details.name.trim());
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="new-label-title" noValidate>
      <header style={{ margin: 0 }}>
        <h3 id="new-label-title">Create one label</h3>
        <span className="muted">
          Need many? <Link to="/brand/bulk/new">Start a print job</Link>
        </span>
      </header>
      <div style={{ maxWidth: 320 }}>
        <Field id="label-serial" label="Serial number" error={tried && noSerial}>
          <input className="mono" autoFocus value={serial} maxLength={60} onChange={(e) => setSerial(e.target.value)} placeholder="e.g. SN-2026-00010" />
        </Field>
      </div>
      <ProductFields idPrefix="label-product" value={details} onChange={setDetails} errors={tried ? problems : {}} />
      <FormError message={create.error} />
      <div className="actions">
        <button type="submit" className="btn primary" disabled={create.busy}>
          {create.busy ? 'Creating label…' : 'Create label'}
        </button>
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}

export default function Products() {
  const api = useBrandApi();
  const toast = useToast();
  const navigate = useNavigate();
  const { account, viewBrand, isBrandAdmin, can } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? '';
  const [params, setParams] = useSearchParams();
  const product = params.get('product') ?? '';
  const creating = params.get('new') === '1';
  const [text, setText] = useState('');
  const [size, setSize] = useState(7.5);
  const [shown, setShown] = useState(SHOW);
  const [busy, setBusy] = useState<number | null>(null);
  const labelsRef = useRef<HTMLElement>(null);

  const products = useLoad((signal) => api.get<ProductGroup[]>('/api/brand/products', undefined, signal), [api]);
  const labels = useLoad((signal) => api.get<LabelRow[]>('/api/brand/labels', { product }, signal), [api, product]);

  function find(next: string) {
    setText(next);
    setShown(SHOW);
  }

  /** Opens one product's labels (or everyone's) and goes down to them. */
  function show(name: string) {
    find('');
    setParams(name ? { product: name } : {}, { replace: true });
    labelsRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }

  async function download(label: LabelRow, file: LabelFile) {
    const name = label.serial ?? `label ${label.id}`;
    setBusy(label.id);
    try {
      await api.download(`/api/brand/labels/${label.id}/files/${file.kind}`, { size_mm: size }, `${label.serial ?? label.id}-${file.kind}.${file.ext}`);
      toast(`${file.label} of ${name} downloaded`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const list = products.data ?? [];
  const all = labels.data ?? [];
  const needle = text.trim().toLowerCase();
  const rows = needle ? all.filter((l) => `${l.serial ?? ''} ${l.product} ${l.batch_no ?? ''}`.toLowerCase().includes(needle)) : all;
  const again = (name: string) => `/brand/bulk/new?product=${encodeURIComponent(name)}`;

  return (
    <>
      <PageHead
        title="Products & labels"
        description="Every product you have labels for, and every label. A product appears here with its first label."
        actions={
          creating ? undefined : (
            <>
              <button type="button" className="btn" onClick={() => setParams({ new: '1' })}>
                Create one label
              </button>
              <Link className="btn primary" to="/brand/bulk/new">
                New print job
              </Link>
            </>
          )
        }
      />
      <div className="stack">
        {creating ? (
          <NewLabel
            brandName={brandName}
            onCancel={() => leaveSafely(() => setParams({}, { replace: true }))}
            onCreated={(serial, name) => {
              toast(`Label ${serial} created`);
              find('');
              setParams({ product: name }, { replace: true });
              products.reload();
              labels.reload();
            }}
          />
        ) : null}

        <section className="panel scroll" aria-labelledby="products-title">
          <header>
            <h3 id="products-title">Products</h3>
            {product ? (
              <button type="button" className="btn small" onClick={() => show('')}>
                Show all products
              </button>
            ) : (
              <span className="muted">Select one to see its labels</span>
            )}
          </header>
          {products.error ? <ErrorNote message={products.error} onRetry={products.reload} /> : null}
          {products.loading && !products.data ? <Loading /> : null}
          {products.data && list.length === 0 ? <Empty>No products yet. Your first print job, or one label made above, adds one.</Empty> : null}
          {list.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Batches</th>
                  <th>Labels</th>
                  <th>Scans</th>
                  <th>Matched</th>
                  <th>Latest expiry</th>
                  <th>
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.name} className="link" aria-selected={product === p.name} onClick={() => show(p.name)}>
                    <td>
                      <button
                        type="button"
                        className="row-link"
                        onClick={(e) => {
                          e.stopPropagation();
                          show(p.name);
                        }}
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="mono">{p.batches.length ? p.batches.slice(0, 3).join(', ') + (p.batches.length > 3 ? ` +${p.batches.length - 3}` : '') : '—'}</td>
                    <td className="num">{formatNumber(p.labels)}</td>
                    <td className="num">{formatNumber(p.scans)}</td>
                    <td className="num">{p.genuine_rate === null ? '—' : `${Math.round(p.genuine_rate * 100)}%`}</td>
                    <td>{formatMonthYear(p.expiry_date)}</td>
                    <td>
                      <Link className="btn small" to={again(p.name)} aria-label={`Print ${p.name} again`} onClick={(e) => e.stopPropagation()}>
                        Print again
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <section className="panel scroll" aria-labelledby="labels-title" ref={labelsRef}>
          <header>
            <h3 id="labels-title">Labels · {product || 'all products'}</h3>
            {labels.data ? <span className="muted">{needle ? `${formatNumber(rows.length)} of ${plural(all.length, 'label')}` : plural(all.length, 'label')}</span> : null}
          </header>
          {all.length > 0 ? (
            <div className="filters">
              <input className="grow" type="search" aria-label="Find a serial, batch or product" placeholder="Find a serial, batch or product" value={text} onChange={(e) => find(e.target.value)} />
              <label className="small muted with-select" htmlFor="label-size">
                Code size on downloads
                <select id="label-size" value={size} onChange={(e) => setSize(Number(e.target.value))}>
                  <option value={7.5}>7.5 mm (recommended)</option>
                  <option value={15}>15 mm</option>
                </select>
              </label>
            </div>
          ) : null}
          {labels.error ? <ErrorNote message={labels.error} onRetry={labels.reload} /> : null}
          {labels.loading && !labels.data ? <Loading /> : null}
          {labels.data && rows.length === 0 ? <Empty>{needle ? `No label matches “${text.trim()}”.` : 'No labels yet.'}</Empty> : null}
          {rows.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Serial</th>
                  {product ? null : <th>Product</th>}
                  <th>Batch</th>
                  <th>Created</th>
                  <th>Scans</th>
                  <th>Last scan</th>
                  <th>Download</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, shown).map((l) => {
                  const serial = l.serial;
                  // Only what is out of the ordinary is marked. A code switched off for good has nothing left to print.
                  const told = l.recalled || (l.label_status && l.label_status !== 'active') ? labelForShoppers(l.label_status ?? 'active', l.recalled) : null;
                  const off = l.label_status === 'withdrawn';
                  return (
                    <tr key={l.id}>
                      <td>
                        <span className="mono">{serial ?? l.id}</span>
                        {told ? (
                          <div title={told.note}>
                            <Chip tone={told.tone}>{told.label}</Chip>
                          </div>
                        ) : null}
                      </td>
                      {product ? null : <td>{l.product}</td>}
                      <td className="mono">{l.batch_no ?? '—'}</td>
                      <td>{formatDate(l.created_at)}</td>
                      <td className="num">{formatNumber(l.scans)}</td>
                      <td>{formatShortDateTime(l.last_scan)}</td>
                      <td>
                        <div className="actions" style={{ flexWrap: 'nowrap' }}>
                          {off ? (
                            <span className="small muted">Switched off</span>
                          ) : (
                            <button type="button" className="btn small" disabled={busy !== null} aria-label={`Label PDF of ${serial ?? l.id}`} onClick={() => void download(l, FILES.label)}>
                              {busy === l.id ? 'Preparing…' : FILES.label.label}
                            </button>
                          )}
                          <RowMenu
                            label={`More for ${serial ?? l.id}`}
                            items={[
                              ...(off
                                ? []
                                : [
                                    { label: FILES.codePdf.label, onSelect: () => void download(l, FILES.codePdf) },
                                    { label: FILES.codePng.label, onSelect: () => void download(l, FILES.codePng) },
                                  ]),
                              ...(can('scans') && serial ? [{ label: 'See its scans', onSelect: () => navigate(`/brand/scans?q=${encodeURIComponent(serial)}`) }] : []),
                              ...(l.recalled ? [{ label: 'See the recall', onSelect: () => navigate('/brand/recalls') }] : []),
                              ...(isBrandAdmin && serial && !l.recalled
                                ? [{ label: 'Recall this label', danger: true, onSelect: () => navigate(`/brand/recalls?serial=${encodeURIComponent(serial)}&product=${encodeURIComponent(l.product)}`) }]
                                : []),
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          {rows.length > shown ? (
            <div className="actions" style={{ marginTop: 12, justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={() => setShown((n) => n + SHOW)}>
                Show {Math.min(SHOW, rows.length - shown)} more of {formatNumber(rows.length)}
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
