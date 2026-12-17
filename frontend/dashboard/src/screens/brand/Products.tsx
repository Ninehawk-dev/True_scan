import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import ProductFields, { emptyProduct, productPayload, productProblem } from '../../components/ProductFields';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatMonthYear, formatNumber, formatShortDateTime } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { LabelRow, ProductDetails, ProductGroup } from '../../lib/types';

const SHOW = 100;

const FILES = [
  { kind: 'label-pdf', label: 'Label PDF', ext: 'pdf' },
  { kind: 'pattern-matrix-pdf', label: 'Pattern + Matrix PDF', ext: 'pdf' },
  { kind: 'pattern-matrix-png', label: 'Pattern + Matrix PNG', ext: 'png' },
];

export default function Products() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? '';
  const [product, setProduct] = useState('');
  const [size, setSize] = useState(7.5);
  const [shown, setShown] = useState(SHOW);
  const [busy, setBusy] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [serial, setSerial] = useState('');
  const [details, setDetails] = useState<ProductDetails>(() => emptyProduct(brandName));
  const create = useAction();

  const products = useLoad((signal) => api.get<ProductGroup[]>('/api/brand/products', undefined, signal), [api]);
  const labels = useLoad(
    (signal) => {
      setShown(SHOW);
      return api.get<LabelRow[]>('/api/brand/labels', { product }, signal);
    },
    [api, product],
  );

  async function download(label: LabelRow, file: (typeof FILES)[number]) {
    const key = `${label.id}-${file.kind}`;
    setBusy(key);
    try {
      await api.download(`/api/brand/labels/${label.id}/files/${file.kind}`, { size_mm: size }, `${label.serial ?? label.id}-${file.kind}.${file.ext}`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const created = await create.run(() =>
      api.post<{ serial_number: string }>('/api/brand/labels', {
        serial_number: serial.trim(),
        label: details.name.trim(),
        product: productPayload(details),
      }),
    );
    if (!created) return;
    toast(`Label ${created.serial_number} created`);
    setCreating(false);
    setSerial('');
    products.reload();
    setProduct(details.name.trim());
    labels.reload();
  }

  const problem = productProblem(details) ?? (serial.trim() ? null : 'Enter a serial number for the label.');
  const labelRows = labels.data ?? [];

  return (
    <>
      <PageHead
        title="Products & labels"
        description="Products come from the details entered when labels are created. Download any label for printing."
        actions={
          <>
            <button type="button" className="btn" onClick={() => setCreating((c) => !c)}>
              {creating ? 'Close' : 'Create one label'}
            </button>
            <Link className="btn primary" to="/brand/bulk">
              Bulk labels &amp; artwork
            </Link>
          </>
        }
      />
      <div className="stack">
        {creating ? (
          <form className="panel grid" style={{ gap: 12 }} onSubmit={submit}>
            <h3>New label</h3>
            <div className="field" style={{ maxWidth: 320 }}>
              <label htmlFor="label-serial">Serial number</label>
              <input id="label-serial" className="mono" value={serial} maxLength={60} onChange={(e) => setSerial(e.target.value)} placeholder="e.g. SN-2026-00010" />
            </div>
            <ProductFields idPrefix="label-product" value={details} onChange={setDetails} />
            {create.error ? (
              <p className="notice error" role="alert">
                {create.error}
              </p>
            ) : null}
            <div className="actions">
              <button type="submit" className="btn primary" disabled={create.busy || Boolean(problem)}>
                {create.busy ? 'Creating label…' : 'Create label'}
              </button>
              {problem ? <span className="small muted">{problem}</span> : null}
            </div>
          </form>
        ) : null}

        <section className="panel scroll" aria-labelledby="products-title">
          <header>
            <h3 id="products-title">Products</h3>
            <span className="muted">Select one to see its labels</span>
          </header>
          {products.error ? <ErrorNote message={products.error} onRetry={products.reload} /> : null}
          {products.loading && !products.data ? <Loading /> : null}
          {products.data && products.data.length === 0 ? <Empty>No labels yet. Create one, or start a bulk print job.</Empty> : null}
          {products.data && products.data.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Batches</th>
                  <th>Labels</th>
                  <th>Scans</th>
                  <th>Matched rate</th>
                  <th>Latest expiry</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr className="link" aria-selected={product === ''} onClick={() => setProduct('')}>
                  <td>
                    <b>All products</b>
                  </td>
                  <td />
                  <td className="num">{formatNumber(products.data.reduce((n, p) => n + p.labels, 0))}</td>
                  <td className="num">{formatNumber(products.data.reduce((n, p) => n + p.scans, 0))}</td>
                  <td />
                  <td />
                  <td />
                </tr>
                {products.data.map((p) => (
                  <tr key={p.name} className="link" aria-selected={product === p.name} onClick={() => setProduct(p.name)}>
                    <td>
                      <b>{p.name}</b>
                    </td>
                    <td className="mono">{p.batches.length ? p.batches.slice(0, 3).join(', ') + (p.batches.length > 3 ? ` +${p.batches.length - 3}` : '') : '—'}</td>
                    <td className="num">{formatNumber(p.labels)}</td>
                    <td className="num">{formatNumber(p.scans)}</td>
                    <td className="num">{p.genuine_rate === null ? '—' : `${Math.round(p.genuine_rate * 100)}%`}</td>
                    <td>{formatMonthYear(p.expiry_date)}</td>
                    <td>
                      <Link className="btn small" to={`/brand/bulk/new?product=${encodeURIComponent(p.name)}`} onClick={(e) => e.stopPropagation()}>
                        Run again
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <section className="panel scroll" aria-labelledby="labels-title">
          <header>
            <h3 id="labels-title">Labels · {product || 'all products'}</h3>
            <span className="actions">
              <label className="small muted" htmlFor="label-size">
                PDF pattern size
              </label>
              <select id="label-size" className="btn small" value={size} onChange={(e) => setSize(Number(e.target.value))}>
                <option value={7.5}>7.5 mm (recommended)</option>
                <option value={15}>15 mm</option>
              </select>
            </span>
          </header>
          {labels.error ? <ErrorNote message={labels.error} onRetry={labels.reload} /> : null}
          {labels.loading && !labels.data ? <Loading /> : null}
          {labels.data && labelRows.length === 0 ? <Empty>No labels for this product.</Empty> : null}
          {labelRows.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Serial</th>
                  {product ? null : <th>Product</th>}
                  <th>Batch</th>
                  <th>Created</th>
                  <th>Scans</th>
                  <th>Last scan</th>
                  <th>Downloads</th>
                </tr>
              </thead>
              <tbody>
                {labelRows.slice(0, shown).map((l) => (
                  <tr key={l.id}>
                    <td className="mono">{l.serial ?? l.id}</td>
                    {product ? null : <td>{l.product}</td>}
                    <td className="mono">{l.batch_no ?? '—'}</td>
                    <td>{formatDate(l.created_at)}</td>
                    <td className="num">{l.scans ? formatNumber(l.scans) : <Chip tone="neutral">0</Chip>}</td>
                    <td>{formatShortDateTime(l.last_scan)}</td>
                    <td>
                      <div className="actions">
                        <Link
                          className="btn small"
                          to={`/brand/recalls?serial=${encodeURIComponent(l.serial ?? '')}&product=${encodeURIComponent(l.product)}`}
                        >
                          Recall this code
                        </Link>
                        {FILES.map((file) => (
                          <button key={file.kind} type="button" className="btn small" disabled={busy !== null} onClick={() => void download(l, file)}>
                            {busy === `${l.id}-${file.kind}` ? 'Preparing…' : file.label}
                          </button>
                        ))}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {labelRows.length > shown ? (
            <div className="actions" style={{ marginTop: 12, justifyContent: 'center' }}>
              <button type="button" className="btn" onClick={() => setShown((n) => n + SHOW)}>
                Show {Math.min(SHOW, labelRows.length - shown)} more of {formatNumber(labelRows.length)}
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </>
  );
}
