import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatDateTime, formatNumber, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { ProductGroup, Recall, RecallAction, RecallSeverity } from '../../lib/types';

const SEVERITIES: { value: RecallSeverity; label: string; note: string }[] = [
  { value: 'safety', label: 'Safety recall', note: 'Shoppers are told: Don’t use this product' },
  { value: 'quality', label: 'Quality notice', note: 'Shoppers are told: A notice about this batch' },
  { value: 'withdrawal', label: 'Withdrawn from sale', note: 'Shoppers are told: This batch is no longer sold' },
];

const ACTIONS: { value: RecallAction; label: string }[] = [
  { value: 'return_refund', label: 'Return it to where they bought it, for a refund' },
  { value: 'contact_replacement', label: 'Contact you for a replacement' },
  { value: 'stop_dispose', label: 'Stop using it and dispose of it safely' },
  { value: 'contact_brand', label: 'Contact you before using it' },
  { value: 'none_needed', label: 'Nothing, if already used' },
];

const ACTION_WORDS: Record<RecallAction, string> = {
  return_refund: 'stop using it, keep the pack, and return it to where you bought it for a refund.',
  contact_replacement: 'contact {brand} for a replacement.',
  stop_dispose: 'stop using it and dispose of it safely.',
  contact_brand: 'contact {brand} before using it.',
  none_needed: 'nothing, if you have already used it. Contact {brand} if you still have an unopened pack.',
};

const HEADLINES: Record<RecallSeverity, string> = {
  safety: "Don't use this product",
  quality: 'A notice about this batch',
  withdrawal: 'This batch is no longer sold',
};

/** What the shopper will see, drawn from the same wording the engine sends. */
function ShopperPreview({ severity, reason, action, brand, scope, serial }: {
  severity: RecallSeverity; reason: string; action: RecallAction; brand: string; scope: string; serial: string;
}) {
  const tone = severity === 'safety' ? 'var(--bad-bg)' : severity === 'quality' ? 'var(--warn-bg)' : 'var(--fill)';
  return (
    <div className="phone">
      <div className="bar">
        <span>Shopper's phone</span>
        <span>truescan-verify</span>
      </div>
      <div className="body" style={{ gap: 0 }}>
        <div style={{ background: tone, margin: -16, marginBottom: 12, padding: 16 }}>
          <p className="small" style={{ textTransform: 'uppercase', letterSpacing: '0.12em', fontWeight: 700 }}>
            {severity === 'withdrawal' ? 'Withdrawn' : 'Recall'}
          </p>
          <h3 style={{ marginTop: 6, fontSize: 18 }}>{HEADLINES[severity]}</h3>
          <p className="small" style={{ marginTop: 8 }}>
            <b style={{ color: 'var(--ok)' }}>✓ The code is genuine</b> — but {brand} has recalled this batch.
          </p>
          <p className="small" style={{ marginTop: 8 }}>{reason || 'Your reason appears here.'}</p>
          <p className="small" style={{ marginTop: 8 }}>
            <b>What to do:</b> {ACTION_WORDS[action].replace('{brand}', brand)}
          </p>
          <p className="small muted" style={{ marginTop: 8 }}>
            {scope} · your pack {serial} · recalled {formatDate(todayIso())}
          </p>
        </div>
        <p className="small muted">Product details follow below, as usual. No offer is shown on a recalled scan.</p>
      </div>
    </div>
  );
}

export default function Recalls() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand, isBrandAdmin } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? 'your brand';
  const [params, setParams] = useSearchParams();
  const recalls = useLoad((signal) => api.get<Recall[]>('/api/brand/recalls', undefined, signal), [api]);
  const products = useLoad((signal) => api.get<ProductGroup[]>('/api/brand/products', undefined, signal).catch(() => []), [api]);
  const [open, setOpen] = useState(Boolean(params.get('serial') || params.get('batch')));
  const [form, setForm] = useState({
    severity: 'safety' as RecallSeverity,
    kind: (params.get('serial') ? 'serials' : 'batch') as 'batch' | 'serials' | 'product',
    product_name: params.get('product') ?? '',
    batch_no: params.get('batch') ?? '',
    from_serial: params.get('serial') ?? '',
    to_serial: params.get('serial') ?? '',
    reason: '',
    action: 'return_refund' as RecallAction,
    contact_url: '',
    notice_url: '',
  });
  const create = useAction();

  const problem =
    form.reason.trim().length < 10
      ? 'Write one plain sentence on why, at least 10 characters.'
      : form.kind === 'batch' && !form.batch_no.trim()
        ? 'Choose the batch.'
        : form.kind === 'product' && !form.product_name.trim()
          ? 'Choose the product.'
          : form.kind === 'serials' && !(form.from_serial.trim() && form.to_serial.trim())
            ? 'Enter the code, or the first and last of the range.'
            : null;

  async function publish(event: FormEvent) {
    event.preventDefault();
    const scope =
      form.kind === 'batch'
        ? { kind: 'batch', batch_no: form.batch_no.trim(), product_name: form.product_name.trim() || null }
        : form.kind === 'product'
          ? { kind: 'product', product_name: form.product_name.trim() }
          : { kind: 'serials', from_serial: form.from_serial.trim(), to_serial: form.to_serial.trim() };
    const made = await create.run(() =>
      api.post<Recall>('/api/brand/recalls', {
        severity: form.severity,
        scope,
        reason: form.reason.trim(),
        action: form.action,
        contact_url: form.contact_url.trim() || null,
        notice_url: form.notice_url.trim() || null,
      }),
    );
    if (!made) return;
    recalls.setData((list) => [made, ...(list ?? [])]);
    setOpen(false);
    setParams({}, { replace: true });
    toast('Recall published — shoppers see it on their next scan');
  }

  async function setStatus(recall: Recall, status: 'active' | 'closed') {
    if (status === 'closed' && !window.confirm('Close this recall? Shoppers will stop seeing it.')) return;
    try {
      const updated = await api.patch<Recall>(`/api/brand/recalls/${recall.id}`, { status });
      recalls.setData((list) => (list ?? []).map((r) => (r.id === updated.id ? updated : r)));
    } catch (err) {
      toast(errorText(err));
    }
  }

  const list = recalls.data ?? [];
  const batches = [...new Set((products.data ?? []).flatMap((p) => p.batches))];

  return (
    <>
      <PageHead
        title="Recalls"
        description="Tell shoppers a batch or a single code has been recalled. They see it the moment they scan, above everything else."
        actions={
          isBrandAdmin ? (
            <button type="button" className="btn primary" onClick={() => setOpen((o) => !o)}>
              {open ? 'Close' : 'New recall'}
            </button>
          ) : undefined
        }
      />
      <div className="stack">
        {open && isBrandAdmin ? (
          <form className="panel grid split" style={{ gap: 14 }} onSubmit={publish}>
            <div className="grid" style={{ gap: 12 }}>
              <h3>New recall</h3>
              <div className="field">
                <label htmlFor="rc-sev">How serious</label>
                <select id="rc-sev" value={form.severity} onChange={(e) => setForm({ ...form, severity: e.target.value as RecallSeverity })}>
                  {SEVERITIES.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <span className="hint">{SEVERITIES.find((s) => s.value === form.severity)?.note}</span>
              </div>
              <div className="field">
                <label htmlFor="rc-kind">What it covers</label>
                <select id="rc-kind" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as typeof form.kind })}>
                  <option value="batch">A batch</option>
                  <option value="serials">One code, or a range of codes</option>
                  <option value="product">Every batch of a product</option>
                </select>
              </div>
              {form.kind === 'batch' ? (
                <div className="inline">
                  <div className="field">
                    <label htmlFor="rc-batch">Batch number</label>
                    <input id="rc-batch" className="mono" list="rc-batches" value={form.batch_no} onChange={(e) => setForm({ ...form, batch_no: e.target.value })} />
                    <datalist id="rc-batches">
                      {batches.map((b) => (
                        <option key={b} value={b} />
                      ))}
                    </datalist>
                  </div>
                  <div className="field">
                    <label htmlFor="rc-product-opt">Product (optional)</label>
                    <select id="rc-product-opt" value={form.product_name} onChange={(e) => setForm({ ...form, product_name: e.target.value })}>
                      <option value="">Any product with this batch</option>
                      {(products.data ?? []).map((p) => (
                        <option key={p.name} value={p.name}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              ) : null}
              {form.kind === 'product' ? (
                <div className="field">
                  <label htmlFor="rc-product">Product</label>
                  <select id="rc-product" value={form.product_name} onChange={(e) => setForm({ ...form, product_name: e.target.value })}>
                    <option value="">Choose…</option>
                    {(products.data ?? []).map((p) => (
                      <option key={p.name} value={p.name}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {form.kind === 'serials' ? (
                <div className="inline">
                  <div className="field">
                    <label htmlFor="rc-from">Code, or first of the range</label>
                    <input id="rc-from" className="mono" value={form.from_serial} onChange={(e) => setForm({ ...form, from_serial: e.target.value, to_serial: form.to_serial || e.target.value })} />
                  </div>
                  <div className="field">
                    <label htmlFor="rc-to">Last of the range</label>
                    <input id="rc-to" className="mono" value={form.to_serial} onChange={(e) => setForm({ ...form, to_serial: e.target.value })} />
                    <span className="hint">Same code in both boxes recalls just that one.</span>
                  </div>
                </div>
              ) : null}
              <div className="field">
                <label htmlFor="rc-reason">Why, in one plain sentence</label>
                <textarea id="rc-reason" maxLength={200} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Some bottles in this batch may have a loose cap seal." />
                <span className="hint">{form.reason.length}/200 · shown to shoppers as your words</span>
              </div>
              <div className="field">
                <label htmlFor="rc-action">What shoppers should do</label>
                <select id="rc-action" value={form.action} onChange={(e) => setForm({ ...form, action: e.target.value as RecallAction })}>
                  {ACTIONS.map((a) => (
                    <option key={a.value} value={a.value}>
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="inline">
                <div className="field">
                  <label htmlFor="rc-contact">Contact link</label>
                  <input id="rc-contact" className="mono" value={form.contact_url} onChange={(e) => setForm({ ...form, contact_url: e.target.value })} placeholder="https://, mailto: or tel:" />
                </div>
                <div className="field">
                  <label htmlFor="rc-notice">Full notice link</label>
                  <input id="rc-notice" className="mono" value={form.notice_url} onChange={(e) => setForm({ ...form, notice_url: e.target.value })} placeholder="https://" />
                </div>
              </div>
              {create.error ? (
                <p className="notice error" role="alert">
                  {create.error}
                </p>
              ) : null}
              <div className="actions">
                <button type="submit" className="btn primary" disabled={create.busy || Boolean(problem)}>
                  {create.busy ? 'Publishing…' : 'Publish recall'}
                </button>
                {problem ? <span className="small muted">{problem}</span> : null}
              </div>
              <p className="small muted">Publishing is immediate and public. Every recall and change is kept on record.</p>
            </div>
            <ShopperPreview
              severity={form.severity}
              reason={form.reason}
              action={form.action}
              brand={brandName}
              scope={form.kind === 'batch' ? `batch ${form.batch_no || '—'}` : form.kind === 'product' ? form.product_name || 'this product' : `serials ${form.from_serial || '—'} to ${form.to_serial || '—'}`}
              serial={form.from_serial || 'SN-000123'}
            />
          </form>
        ) : null}

        <div className="panel scroll">
          {recalls.error ? <ErrorNote message={recalls.error} onRetry={recalls.reload} /> : null}
          {recalls.loading && !recalls.data ? <Loading /> : null}
          {recalls.data && list.length === 0 ? <Empty>No recalls. Shoppers see nothing extra when they scan.</Empty> : null}
          {list.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Covers</th>
                  <th>How serious</th>
                  <th>Why</th>
                  <th>Recalled</th>
                  <th>Shoppers told</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.scope_label}</td>
                    <td>
                      <Chip tone={r.severity === 'safety' ? 'bad' : r.severity === 'quality' ? 'warn' : 'neutral'}>
                        {SEVERITIES.find((s) => s.value === r.severity)?.label}
                      </Chip>
                    </td>
                    <td className="wrap">{r.reason}</td>
                    <td>{formatDate(r.recalled_on)}</td>
                    <td className="num">{formatNumber(r.seen)}</td>
                    <td>
                      <Chip tone={r.status === 'active' ? 'ok' : 'neutral'}>{r.status === 'active' ? 'Live' : 'Closed'}</Chip>
                      {r.closed_at ? <div className="small muted">{formatDateTime(r.closed_at)}</div> : null}
                    </td>
                    <td>
                      {isBrandAdmin ? (
                        <button type="button" className="btn small" onClick={() => void setStatus(r, r.status === 'active' ? 'closed' : 'active')}>
                          {r.status === 'active' ? 'Close' : 'Reopen'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
    </>
  );
}
