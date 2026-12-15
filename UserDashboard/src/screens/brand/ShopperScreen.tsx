import { useRef, useState } from 'react';
import { Chip, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { ProductGroup, RelatedItem, Storefront, StorefrontScope } from '../../lib/types';

const STATES = [
  { value: 'off', label: 'Off', note: 'Shoppers see the screen exactly as it is today' },
  { value: 'demo', label: 'Demo only', note: 'Only the calibrated scanner shows these blocks' },
  { value: 'live', label: 'Live', note: 'Every shopper sees them after a genuine scan' },
] as const;

/** The shopper's screen, drawn from the same settings the engine sends. */
function Preview({ settings, product, brand }: { settings: Storefront; product: string; brand: string }) {
  const on = settings.state !== 'off';
  return (
    <div className="phone">
      <div className="bar">
        <span>Shopper's phone</span>
        <span>truescan-verify</span>
      </div>
      <div className="body">
        <div style={{ textAlign: 'center', display: 'grid', gap: 6 }}>
          <div className="tick" aria-hidden="true">✓</div>
          <h3 style={{ color: 'var(--ok)', fontSize: 18 }}>Genuine product</h3>
          <span className="small muted">Verified against the manufacturer's registry</span>
        </div>
        <div className="panel small" style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <div style={{ width: 44, height: 44, borderRadius: 8, background: 'var(--fill)' }} />
          <div>
            <b>{product || 'Product name'}</b>
            <br />
            <span className="muted">{brand}</span>
          </div>
        </div>
        <div className="panel small muted">MRP · Batch · Expiry · Origin</div>
        {on && settings.show_carousel && settings.images.length > 0 ? (
          <img src={settings.images[0]?.url} alt="" style={{ width: '100%', borderRadius: 8 }} />
        ) : null}
        {on && settings.show_video && settings.video_id ? (
          <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', background: 'var(--ink)' }}>
            <img src={`https://i.ytimg.com/vi/${settings.video_id}/hqdefault.jpg`} alt="" style={{ width: '100%', display: 'block', opacity: 0.9 }} />
            <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 22, color: '#fff' }}>▶</span>
          </div>
        ) : null}
        <div className="panel" style={{ display: 'grid', gap: 6, borderColor: 'var(--line-strong)' }}>
          <span className="small muted">Offer from {brand} · Ad</span>
          <b>Your live coupon appears here</b>
        </div>
        {on && settings.show_related && settings.related.length > 0 ? (
          <div>
            <p className="small muted" style={{ marginBottom: 6 }}>You may also like</p>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
              {settings.related.map((item) => (
                <div key={item.url} style={{ width: 96, flex: 'none' }}>
                  <div style={{ height: 64, borderRadius: 8, background: 'var(--fill)' }} />
                  <span className="small">{item.name}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {on && settings.show_store && settings.store_url ? (
          <span className="btn primary block" style={{ textAlign: 'center' }}>{settings.store_label || `Shop ${brand}`}</span>
        ) : null}
        <p className="small muted">A recall or an expired date hides everything below the verdict.</p>
      </div>
    </div>
  );
}

export default function ShopperScreen() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand } = useSession();
  const brand = viewBrand?.name ?? account?.brand_name ?? 'your brand';
  const [product, setProduct] = useState('');
  // Which labels these blocks are for: every code of the product, one batch, or named codes.
  const [scope, setScope] = useState<StorefrontScope>({ kind: 'product' });
  const scopeQuery = {
    kind: scope.kind,
    batch_no: scope.batch_no ?? '',
    from_serial: scope.from_serial ?? '',
    to_serial: scope.to_serial ?? '',
  };
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState<Storefront | null>(null);
  const save = useAction();

  const products = useLoad((signal) => api.get<ProductGroup[]>('/api/brand/products', undefined, signal), [api]);
  const settings = useLoad(
    async (signal) => {
      if (!product) return null;
      const found = await api.get<Storefront>('/api/brand/storefront', { product, ...scopeQuery }, signal);
      setDraft(found);
      return found;
    },
    [api, product, scope.kind, scope.batch_no, scope.from_serial, scope.to_serial],
  );
  const saved = useLoad((signal) => api.get<Storefront[]>('/api/brand/storefronts', undefined, signal), [api]);

  const set = (changes: Partial<Storefront>) => setDraft((d) => (d ? { ...d, ...changes } : d));
  const setRelated = (items: RelatedItem[]) => set({ related: items });

  async function publish() {
    if (!draft) return;
    const result = await save.run(() =>
      api.patchPut<Storefront>('/api/brand/storefront', {
        product_name: product,
        scope,
        state: draft.state,
        show_video: draft.show_video,
        show_carousel: draft.show_carousel,
        show_store: draft.show_store,
        show_related: draft.show_related,
        video_url: draft.video_url || null,
        store_url: draft.store_url || null,
        store_label: draft.store_label || null,
        related: draft.related.filter((r) => r.name.trim() && r.url.trim()),
      }),
    );
    if (result) {
      setDraft(result);
      settings.reload();
      toast(result.state === 'off' ? 'Saved — shoppers see the screen as before' : `Saved for ${result.scope_label}`);
    }
  }

  async function upload(file: File) {
    const form = new FormData();
    form.append('product', product);
    form.append('file', file);
    form.append('kind', scope.kind);
    if (scope.batch_no) form.append('batch_no', scope.batch_no);
    if (scope.from_serial) form.append('from_serial', scope.from_serial);
    if (scope.to_serial) form.append('to_serial', scope.to_serial);
    try {
      const result = await api.postForm<{ images: Storefront['images'] }>('/api/brand/storefront/images', form);
      set({ images: result.images });
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function removeImage(url: string) {
    try {
      const query = new URLSearchParams({ product, url, kind: scope.kind });
      if (scope.batch_no) query.set('batch_no', scope.batch_no);
      if (scope.from_serial) query.set('from_serial', scope.from_serial);
      if (scope.to_serial) query.set('to_serial', scope.to_serial);
      const result = await api.del<{ images: Storefront['images'] }>(`/api/brand/storefront/images?${query}`);
      set({ images: result.images });
    } catch (err) {
      toast(errorText(err));
    }
  }

  return (
    <>
      <PageHead
        title="Shopper screen"
        description="What a shopper sees after a genuine scan of this product, below the verification. Everything is off until you turn it on."
      />
      <div className="stack">
        <div className="panel inline" style={{ alignItems: 'flex-end' }}>
          <div className="field">
            <label htmlFor="sf-product">Product</label>
            <select id="sf-product" value={product} onChange={(e) => setProduct(e.target.value)}>
              <option value="">Choose a product…</option>
              {(products.data ?? []).map((p) => (
                <option key={p.name} value={p.name}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="sf-scope">These blocks are for</label>
            <select id="sf-scope" value={scope.kind} onChange={(e) => setScope({ kind: e.target.value as StorefrontScope['kind'] })}>
              <option value="product">Every code of this product</option>
              <option value="batch">One batch</option>
              <option value="serials">A code, or a range of codes</option>
            </select>
          </div>
          {scope.kind === 'batch' ? (
            <div className="field">
              <label htmlFor="sf-batch">Batch</label>
              <input id="sf-batch" className="mono" list="sf-batches" value={scope.batch_no ?? ''}
                     onChange={(e) => setScope({ kind: 'batch', batch_no: e.target.value })} />
              <datalist id="sf-batches">
                {(products.data ?? []).flatMap((p) => p.batches).map((b) => <option key={b} value={b} />)}
              </datalist>
            </div>
          ) : null}
          {scope.kind === 'serials' ? (
            <>
              <div className="field">
                <label htmlFor="sf-from">Code, or first of the range</label>
                <input id="sf-from" className="mono" value={scope.from_serial ?? ''}
                       onChange={(e) => setScope({ ...scope, kind: 'serials', from_serial: e.target.value, to_serial: scope.to_serial || e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="sf-to">Last of the range</label>
                <input id="sf-to" className="mono" value={scope.to_serial ?? ''}
                       onChange={(e) => setScope({ ...scope, kind: 'serials', to_serial: e.target.value })} />
                <span className="hint">Same code in both boxes applies to just that one.</span>
              </div>
            </>
          ) : null}
          {draft ? <Chip tone={draft.state === 'live' ? 'ok' : draft.state === 'demo' ? 'warn' : 'neutral'}>
            {STATES.find((s) => s.value === draft.state)?.label}
          </Chip> : null}
        </div>

        {(saved.data ?? []).length > 0 ? (
          <div className="panel scroll">
            <header>
              <h3>Already set up</h3>
              <span className="muted">The narrowest setting wins: a code beats its batch, which beats the product</span>
            </header>
            <table>
              <thead>
                <tr><th>Product</th><th>Applies to</th><th>Blocks</th><th>Who sees it</th></tr>
              </thead>
              <tbody>
                {(saved.data ?? []).map((row) => (
                  <tr key={`${row.product_name}-${row.scope_label}`}>
                    <td>{row.product_name}</td>
                    <td className="mono">{row.scope_label}</td>
                    <td className="small">
                      {[row.show_video && 'video', row.show_carousel && 'images', row.show_related && 'related', row.show_store && 'store']
                        .filter(Boolean).join(' · ') || 'none'}
                    </td>
                    <td>
                      <Chip tone={row.state === 'live' ? 'ok' : row.state === 'demo' ? 'warn' : 'neutral'}>
                        {STATES.find((s) => s.value === row.state)?.label}
                      </Chip>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}

        {settings.loading && product ? <Loading /> : null}
        {settings.error ? <ErrorNote message={settings.error} onRetry={settings.reload} /> : null}

        {draft && product ? (
          <div className="grid split">
            <div className="grid" style={{ gap: 12 }}>
              <section className="panel grid" style={{ gap: 10 }}>
                <h3>Who sees it</h3>
                {STATES.map((s) => (
                  <label key={s.value} className="check" htmlFor={`sf-state-${s.value}`}>
                    <input id={`sf-state-${s.value}`} type="radio" name="sf-state" checked={draft.state === s.value}
                           onChange={() => set({ state: s.value })} />
                    <span>
                      {s.label}
                      <br />
                      <span className="small muted">{s.note}</span>
                    </span>
                  </label>
                ))}
              </section>

              <section className="panel grid" style={{ gap: 12 }}>
                <h3>Blocks</h3>
                <label className="check" htmlFor="sf-video-on">
                  <input id="sf-video-on" type="checkbox" checked={draft.show_video} onChange={(e) => set({ show_video: e.target.checked })} />
                  Demo video
                </label>
                {draft.show_video ? (
                  <div className="field">
                    <label htmlFor="sf-video">YouTube link</label>
                    <input id="sf-video" className="mono" value={draft.video_url ?? ''} placeholder="https://www.youtube.com/watch?v=…"
                           onChange={(e) => set({ video_url: e.target.value })} />
                    <span className="hint">Played inside the app; nothing loads from YouTube until a shopper presses play.</span>
                  </div>
                ) : null}

                <label className="check" htmlFor="sf-carousel-on">
                  <input id="sf-carousel-on" type="checkbox" checked={draft.show_carousel} onChange={(e) => set({ show_carousel: e.target.checked })} />
                  Ad images
                </label>
                {draft.show_carousel ? (
                  <div className="grid" style={{ gap: 8 }}>
                    <div className="inline">
                      {draft.images.map((img) => (
                        <div key={img.url} className="field" style={{ flex: '0 0 92px' }}>
                          <img src={img.url} alt="" style={{ width: 92, height: 62, objectFit: 'cover', borderRadius: 6 }} />
                          <button type="button" className="link-btn small" onClick={() => void removeImage(img.url)}>
                            Remove
                          </button>
                        </div>
                      ))}
                    </div>
                    <input ref={fileRef} type="file" accept="image/*" onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (file) void upload(file);
                    }} />
                    <span className="hint">Up to 5 images, 6 MB each. They advance slowly on the shopper's screen.</span>
                  </div>
                ) : null}

                <label className="check" htmlFor="sf-store-on">
                  <input id="sf-store-on" type="checkbox" checked={draft.show_store} onChange={(e) => set({ show_store: e.target.checked })} />
                  Button to your store
                </label>
                {draft.show_store ? (
                  <div className="inline">
                    <div className="field">
                      <label htmlFor="sf-store">Store link</label>
                      <input id="sf-store" className="mono" value={draft.store_url ?? ''} placeholder="https://" onChange={(e) => set({ store_url: e.target.value })} />
                    </div>
                    <div className="field">
                      <label htmlFor="sf-store-label">Button text</label>
                      <input id="sf-store-label" maxLength={40} value={draft.store_label ?? ''} placeholder={`Shop ${brand}`} onChange={(e) => set({ store_label: e.target.value })} />
                    </div>
                  </div>
                ) : null}

                <label className="check" htmlFor="sf-related-on">
                  <input id="sf-related-on" type="checkbox" checked={draft.show_related} onChange={(e) => set({ show_related: e.target.checked })} />
                  You may also like
                </label>
                {draft.show_related ? (
                  <div className="grid" style={{ gap: 8 }}>
                    {draft.related.map((item, i) => (
                      <div className="inline" key={i}>
                        <div className="field">
                          <label htmlFor={`sf-rel-name-${i}`}>Name</label>
                          <input id={`sf-rel-name-${i}`} value={item.name} maxLength={80}
                                 onChange={(e) => setRelated(draft.related.map((r, j) => (j === i ? { ...r, name: e.target.value } : r)))} />
                        </div>
                        <div className="field">
                          <label htmlFor={`sf-rel-url-${i}`}>Link</label>
                          <input id={`sf-rel-url-${i}`} className="mono" value={item.url} placeholder="https://"
                                 onChange={(e) => setRelated(draft.related.map((r, j) => (j === i ? { ...r, url: e.target.value } : r)))} />
                        </div>
                        <div className="field">
                          <label htmlFor={`sf-rel-img-${i}`}>Image link</label>
                          <input id={`sf-rel-img-${i}`} className="mono" value={item.image_url ?? ''} placeholder="https://"
                                 onChange={(e) => setRelated(draft.related.map((r, j) => (j === i ? { ...r, image_url: e.target.value } : r)))} />
                        </div>
                        <div className="field" style={{ flex: '0 0 auto' }}>
                          <button type="button" className="btn small danger" onClick={() => setRelated(draft.related.filter((_, j) => j !== i))}>
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                    {draft.related.length < 8 ? (
                      <button type="button" className="btn small" onClick={() => setRelated([...draft.related, { name: '', url: '' }])}>
                        Add a product
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </section>

              {save.error ? <p className="notice error" role="alert">{save.error}</p> : null}
              <div className="actions">
                <button type="button" className="btn primary" disabled={save.busy} onClick={() => void publish()}>
                  {save.busy ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>

            <Preview settings={draft} product={product} brand={brand} />
          </div>
        ) : null}
      </div>
    </>
  );
}
