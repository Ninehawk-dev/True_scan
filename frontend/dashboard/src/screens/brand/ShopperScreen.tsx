import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import KeptNote from '../../components/KeptNote';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast, type Tone } from '../../components/ui';
import { errorText } from '../../lib/api';
import { clearDraft, readDraft } from '../../lib/draft';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useDraftKey, useKeepDraft } from '../../lib/keepDraft';
import { useSession } from '../../lib/session';
import type { ProductName, Storefront, StorefrontScope } from '../../lib/types';
import { leaveSafely, useUnsaved } from '../../lib/unsaved';

type State = Storefront['state'];

const STATES: { value: State; label: string; note: string; tone: Tone }[] = [
  { value: 'off', label: 'Off', note: 'Shoppers see only the product details.', tone: 'neutral' },
  { value: 'demo', label: 'Demo only', note: 'Only the test scanner shows it, so you can look at it first.', tone: 'warn' },
  { value: 'live', label: 'Live', note: 'Every shopper sees it, after a scan that matches your records.', tone: 'ok' },
];
const stateOf = (value: State) => STATES.find((s) => s.value === value) ?? { value, label: value, note: '', tone: 'neutral' as Tone };

const MAX_IMAGES = 5;
const MAX_RELATED = 8;

/** Which labels one set of settings is for. */
interface Target {
  product: string;
  scope: StorefrontScope;
}

function scopeText(scope: StorefrontScope): string {
  if (scope.kind === 'batch') return `Batch ${scope.batch_no ?? ''}`;
  if (scope.kind === 'serials') return scope.from_serial === scope.to_serial ? `Label ${scope.from_serial ?? ''}` : `Labels ${scope.from_serial ?? ''} → ${scope.to_serial ?? ''}`;
  return 'Every label';
}

const isComplete = (t: Target) => Boolean(t.product && (t.scope.kind === 'product' || (t.scope.kind === 'batch' ? t.scope.batch_no : t.scope.from_serial && t.scope.to_serial)));
const targetKey = (t: Target) => JSON.stringify([t.product, t.scope.kind, t.scope.batch_no ?? '', t.scope.from_serial ?? '', t.scope.to_serial ?? '']);

const isLink = (text: string | null | undefined) => /^https:\/\/\S+$/.test((text ?? '').trim());
const isYouTube = (text: string | null | undefined) => /^https?:\/\/((www\.|m\.)?youtube\.com|youtu\.be)\/\S+$/.test((text ?? '').trim());

/** What this set shows, in a few words, for the list. */
function blocksText(s: Storefront): string {
  const on = [s.show_video && 'video', s.show_carousel && 'pictures', s.show_store && 'store button', s.show_related && 'other products'].filter(Boolean);
  const text = on.length ? on.join(', ') : 'nothing yet';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** The shopper's screen, drawn from the same settings the engine sends. */
function Preview({ settings, product, brand, showCover }: { settings: Storefront; product: string; brand: string; showCover: boolean }) {
  const on = settings.state !== 'off';
  const related = settings.related.filter((r) => r.name.trim());
  return (
    <div className="phone">
      <div className="bar">
        <span>Shopper's phone</span>
        <span>Preview</span>
      </div>
      <div className="body">
        <div style={{ textAlign: 'center', display: 'grid', gap: 6 }}>
          <div className="tick" aria-hidden="true">✓</div>
          <h3 style={{ color: 'var(--ok)', fontSize: 18 }}>Registered</h3>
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
        {on && settings.show_carousel && settings.images.length > 0 ? <img src={settings.images[0]?.url} alt="" style={{ width: '100%', borderRadius: 8 }} /> : null}
        {on && settings.show_video && settings.video_url ? (
          <div style={{ position: 'relative', borderRadius: 8, overflow: 'hidden', background: '#12161c', minHeight: 96 }}>
            {showCover && settings.video_id ? (
              <img src={`https://i.ytimg.com/vi/${settings.video_id}/hqdefault.jpg`} alt="" style={{ width: '100%', display: 'block', opacity: 0.9 }} />
            ) : null}
            <span style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', fontSize: 22, color: '#fff' }} aria-hidden="true">
              ▶
            </span>
            <span className="sr-only">Your video</span>
          </div>
        ) : null}
        <div className="panel" style={{ display: 'grid', gap: 6, borderColor: 'var(--line-strong)' }}>
          <span className="small muted">Offer from {brand} · Ad</span>
          <b>Your live offer appears here</b>
        </div>
        {on && settings.show_related && related.length > 0 ? (
          <div>
            <p className="small muted" style={{ marginBottom: 6 }}>You may also like</p>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto' }}>
              {related.map((item, i) => (
                <div key={i} style={{ width: 96, flex: 'none' }}>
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
        {on ? null : <p className="small muted">Switched off, so nothing is added here.</p>}
      </div>
    </div>
  );
}

/** One switch, with its own boxes under it while it is on. */
function Block({ id, label, note, on, onChange, children }: { id: string; label: string; note: string; on: boolean; onChange(on: boolean): void; children: ReactNode }) {
  return (
    <div className="grid" style={{ gap: 10 }}>
      <label className="check" htmlFor={id}>
        <input id={id} type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
        <span>
          {label}
          <br />
          <span className="small muted">{note}</span>
        </span>
      </label>
      {on ? (
        <div className="grid" style={{ gap: 10, paddingLeft: 24 }}>
          {children}
        </div>
      ) : null}
    </div>
  );
}

function Settings({ target, start, kept, brand, onSaved, onRemoved, onCancel }: { target: Target; start: Storefront; kept: Storefront | null; brand: string; onSaved(saved: Storefront): void; onRemoved?: () => void; onCancel(): void }) {
  const api = useBrandApi();
  const toast = useToast();
  // Pictures are stored on their own, so they are always the saved ones.
  const [draft, setDraft] = useState<Storefront>(kept ? { ...kept, images: start.images } : start);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const save = useAction();
  const remove = useAction();
  const form = useRef<HTMLFormElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { product, scope } = target;
  const set = (changes: Partial<Storefront>) => setDraft((now) => ({ ...now, ...changes }));

  // Pictures are stored the moment they are added, so they never count as unsaved.
  const typed = (s: Storefront) => JSON.stringify({ ...s, images: null });
  const changed = typed(draft) !== typed(start);
  useUnsaved(changed);
  const key = useDraftKey('screen');
  useKeepDraft(key, { target, settings: draft }, changed);

  const related = draft.related.map((r) => ({
    name: r.name.trim() ? null : 'Give it a name.',
    url: isLink(r.url) ? null : r.url.trim() ? 'Start it with https://' : `Add a link for ${r.name.trim() || 'this product'}.`,
    image: !r.image_url || isLink(r.image_url) ? null : 'Start it with https://',
  }));
  const problems = {
    video: draft.show_video && !isYouTube(draft.video_url) ? "Paste a YouTube link, from the video's Share button." : null,
    store: draft.show_store && !isLink(draft.store_url) ? 'Start it with https://' : null,
    related: draft.show_related && related.some((r) => r.name || r.url || r.image),
  };

  async function send() {
    const result = await save.run(() =>
      api.patchPut<Storefront>('/api/brand/storefront', {
        product_name: product,
        scope,
        state: draft.state,
        show_video: draft.show_video,
        show_carousel: draft.show_carousel,
        show_store: draft.show_store,
        show_related: draft.show_related,
        video_url: draft.video_url?.trim() || null,
        store_url: draft.store_url?.trim() || null,
        store_label: draft.store_label?.trim() || null,
        related: draft.related.filter((r) => r.name.trim() && r.url.trim()).map((r) => ({ name: r.name.trim(), url: r.url.trim(), image_url: r.image_url?.trim() || null })),
      }),
    );
    if (!result) return;
    clearDraft(key);
    onSaved(result);
  }

  async function removeAll() {
    const query = new URLSearchParams({ product, kind: scope.kind });
    for (const name of ['batch_no', 'from_serial', 'to_serial'] as const) if (scope[name]) query.set(name, scope[name]);
    const done = await remove.run(async () => {
      await api.del(`/api/brand/storefront?${query}`);
      return true;
    });
    if (!done) return;
    clearDraft(key);
    onRemoved?.();
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (problems.video || problems.store || problems.related) return showFirstProblem(form.current);
    save.setError(null);
    // Going live is the one change every shopper notices, so it asks first.
    if (draft.state === 'live' && start.state !== 'live') setAsking(true);
    else void send();
  }

  async function upload(file: File) {
    const body = new FormData();
    body.append('product', product);
    body.append('file', file);
    body.append('kind', scope.kind);
    if (scope.batch_no) body.append('batch_no', scope.batch_no);
    if (scope.from_serial) body.append('from_serial', scope.from_serial);
    if (scope.to_serial) body.append('to_serial', scope.to_serial);
    setUploading(true);
    try {
      set({ images: (await api.postForm<{ images: Storefront['images'] }>('/api/brand/storefront/images', body)).images });
      toast('Picture added');
    } catch (err) {
      toast(errorText(err));
    } finally {
      setUploading(false);
    }
  }

  async function removeImage(url: string) {
    const query = new URLSearchParams({ product, url, kind: scope.kind });
    if (scope.batch_no) query.set('batch_no', scope.batch_no);
    if (scope.from_serial) query.set('from_serial', scope.from_serial);
    if (scope.to_serial) query.set('to_serial', scope.to_serial);
    try {
      set({ images: (await api.del<{ images: Storefront['images'] }>(`/api/brand/storefront/images?${query}`)).images });
      toast('Picture removed');
    } catch (err) {
      toast(errorText(err));
    }
  }

  const changeRelated = (index: number, changes: Partial<Storefront['related'][number]>) => set({ related: draft.related.map((r, i) => (i === index ? { ...r, ...changes } : r)) });

  return (
    <form ref={form} className="grid split" onSubmit={submit} aria-label={`Settings for ${product}`} noValidate>
      <div className="grid" style={{ gap: 12 }}>
        <section className="panel grid" style={{ gap: 10 }} aria-labelledby="sf-who">
          <h3 id="sf-who">Who sees it</h3>
          {STATES.map((s) => (
            <label key={s.value} className="check" htmlFor={`sf-state-${s.value}`}>
              <input id={`sf-state-${s.value}`} type="radio" name="sf-state" checked={draft.state === s.value} onChange={() => set({ state: s.value })} />
              <span>
                {s.label}
                <br />
                <span className="small muted">{s.note}</span>
              </span>
            </label>
          ))}
        </section>

        <section className="panel grid" style={{ gap: 14 }} aria-labelledby="sf-what">
          <h3 id="sf-what">What to show</h3>
          <Block id="sf-video-on" label="Video" note="Plays inside the app; nothing loads from YouTube until the shopper presses play." on={draft.show_video} onChange={(on) => set({ show_video: on })}>
            <Field id="sf-video" label="YouTube link" error={tried && problems.video}>
              <input className="mono" value={draft.video_url ?? ''} placeholder="https://www.youtube.com/watch?v=…" onChange={(e) => set({ video_url: e.target.value })} />
            </Field>
          </Block>

          <Block id="sf-carousel-on" label="Pictures" note={`Up to ${MAX_IMAGES}, shown one after the other.`} on={draft.show_carousel} onChange={(on) => set({ show_carousel: on })}>
            {draft.images.length > 0 ? (
              <div className="inline">
                {draft.images.map((img, i) => (
                  <div key={img.url} className="field" style={{ flex: '0 0 92px' }}>
                    <img src={img.url} alt={`Picture ${i + 1}`} style={{ width: 92, height: 62, objectFit: 'cover', borderRadius: 6 }} />
                    <button type="button" className="link-btn small" aria-label={`Remove picture ${i + 1}`} onClick={() => void removeImage(img.url)}>
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            <div className="actions">
              <button type="button" className="btn small" disabled={uploading || draft.images.length >= MAX_IMAGES} onClick={() => picker.current?.click()}>
                {uploading ? 'Adding…' : 'Add a picture'}
              </button>
              <span className="small muted">
                {draft.images.length >= MAX_IMAGES ? `That is the most, ${MAX_IMAGES}. Remove one to add another.` : 'Up to 6 MB each. Pictures are saved straight away.'}
              </span>
            </div>
            <input
              ref={picker}
              type="file"
              accept="image/*"
              hidden
              aria-label="Picture file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void upload(file);
              }}
            />
          </Block>

          <Block id="sf-store-on" label="Button to your store" note="Opens your shop in the shopper's browser." on={draft.show_store} onChange={(on) => set({ show_store: on })}>
            <div className="inline">
              <Field id="sf-store" label="Store link" error={tried && problems.store}>
                <input className="mono" type="url" value={draft.store_url ?? ''} placeholder="https://" onChange={(e) => set({ store_url: e.target.value })} />
              </Field>
              <Field id="sf-store-label" label="Button text" optional>
                <input maxLength={40} value={draft.store_label ?? ''} placeholder={`Shop ${brand}`} onChange={(e) => set({ store_label: e.target.value })} />
              </Field>
            </div>
          </Block>

          <Block
            id="sf-related-on"
            label="You may also like"
            note="A short list of your other products."
            on={draft.show_related}
            onChange={(on) => set({ show_related: on, related: on && draft.related.length === 0 ? [{ name: '', url: '' }] : draft.related })}
          >
            {draft.related.map((item, i) => (
              <div className="inline" key={i}>
                <Field id={`sf-rel-name-${i}`} label="Name" error={tried && related[i]?.name}>
                  <input value={item.name} maxLength={80} onChange={(e) => changeRelated(i, { name: e.target.value })} />
                </Field>
                <Field id={`sf-rel-url-${i}`} label="Link" error={tried && related[i]?.url}>
                  <input className="mono" type="url" value={item.url} placeholder="https://" onChange={(e) => changeRelated(i, { url: e.target.value })} />
                </Field>
                <Field id={`sf-rel-img-${i}`} label="Picture link" optional error={tried && related[i]?.image}>
                  <input className="mono" type="url" value={item.image_url ?? ''} placeholder="https://" onChange={(e) => changeRelated(i, { image_url: e.target.value })} />
                </Field>
                <div className="field" style={{ flex: '0 0 auto', alignContent: 'end' }}>
                  <button type="button" className="btn small" aria-label={`Remove ${item.name || `product ${i + 1}`}`} onClick={() => set({ related: draft.related.filter((_, j) => j !== i) })}>
                    Remove
                  </button>
                </div>
              </div>
            ))}
            {draft.related.length < MAX_RELATED ? (
              <div>
                <button type="button" className="btn small" onClick={() => set({ related: [...draft.related, { name: '', url: '' }] })}>
                  Add a product
                </button>
              </div>
            ) : null}
          </Block>
        </section>

        <FormError message={asking ? null : save.error} />
        <div className="actions">
          <button type="submit" className="btn primary" disabled={save.busy}>
            {save.busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="btn" disabled={save.busy} onClick={() =>
              leaveSafely(() => {
                clearDraft(key);
                onCancel();
              })
            }
          >
            Cancel
          </button>
          {onRemoved ? (
            <button type="button" className="btn" disabled={save.busy || uploading} onClick={() => {
                remove.setError(null);
                setRemoving(true);
              }}
            >
              Remove
            </button>
          ) : null}
        </div>
      </div>

      <aside className="stack" aria-label="Shopper preview">
        <Preview settings={draft} product={product} brand={brand} showCover={draft.video_url === start.video_url} />
        <p className="small muted">On a recalled or expired pack, shoppers see none of this and no offer.</p>
      </aside>

      {removing ? (
        <ConfirmDialog
          title="Remove this shopper screen?"
          confirmLabel="Remove"
          busyLabel="Removing…"
          danger
          busy={remove.busy}
          error={remove.error}
          onCancel={() => setRemoving(false)}
          onConfirm={() => void removeAll()}
        >
          <p>
            Its settings and pictures for <b>{product}</b>, {scopeText(scope).replace(/^E/, 'e')}, are deleted and can't be brought back. To hide it for a while, switch it off instead.
          </p>
        </ConfirmDialog>
      ) : null}
      {asking ? (
        <ConfirmDialog
          title="Show this to every shopper?"
          confirmLabel="Go live"
          busyLabel="Saving…"
          careful
          busy={save.busy}
          error={save.error}
          onCancel={() => setAsking(false)}
          onConfirm={() => void send()}
        >
          <p>
            It appears straight away for <b>{product}</b>, {scopeText(scope).replace(/^E/, 'e')}. You can switch it off again at any time.
          </p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}

/** Which product, and which of its labels. Another choice loads another set of settings, so a half-made one asks before it goes. */
function PickTarget({ target, products, chip, onChange }: { target: Target; products: ProductName[]; chip?: ReactNode; onChange(target: Target): void }) {
  const { product, scope } = target;
  const [range, setRange] = useState({ from: scope.from_serial ?? '', to: scope.to_serial ?? '' });
  const batches = products.find((p) => p.name === product)?.batches ?? [];
  const names = [...new Set([...products.map((p) => p.name), ...(product ? [product] : [])])];

  const first = range.from.trim();
  const last = range.to.trim() || first;
  const wrongWay = Boolean(first) && first.length === last.length && first > last;
  const applied = scope.kind === 'serials' && scope.from_serial === first && scope.to_serial === last;
  const go = (next: Target) => leaveSafely(() => onChange(next));
  const useRange = () => {
    if (first && !wrongWay && !applied) go({ product, scope: { kind: 'serials', from_serial: first, to_serial: last } });
  };

  return (
    <section className="panel inline" style={{ alignItems: 'flex-start' }} aria-label="Which labels">
      <Field id="sf-product" label="Product">
        <select value={product} onChange={(e) => go({ product: e.target.value, scope: { kind: 'product' } })}>
          <option value="">Choose a product…</option>
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </Field>
      <Field id="sf-scope" label="For which of its labels">
        <select value={scope.kind} disabled={!product} onChange={(e) => go({ product, scope: { kind: e.target.value as StorefrontScope['kind'] } })}>
          <option value="product">Every label</option>
          <option value="batch">One batch</option>
          <option value="serials">One label, or a range</option>
        </select>
      </Field>
      {product && scope.kind === 'batch' ? (
        <Field id="sf-batch" label="Batch" hint={batches.length === 0 ? 'This product has no batches yet.' : undefined}>
          <select value={scope.batch_no ?? ''} onChange={(e) => go({ product, scope: { kind: 'batch', batch_no: e.target.value } })}>
            <option value="">Choose a batch…</option>
            {[...new Set([...batches, ...(scope.batch_no ? [scope.batch_no] : [])])].map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {product && scope.kind === 'serials' ? (
        <>
          <Field id="sf-from" label="Serial, or first of the range">
            <input className="mono" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && useRange()} />
          </Field>
          <Field id="sf-to" label="Last of the range" optional error={wrongWay && 'The last serial must come after the first.'}>
            <input className="mono" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && useRange()} />
          </Field>
          {applied ? null : (
            <div className="field" style={{ flex: '0 0 auto', paddingTop: 24 }}>
              <button type="button" className="btn" disabled={!first || wrongWay} onClick={useRange}>
                {last && last !== first ? 'Use these labels' : 'Use this label'}
              </button>
            </div>
          )}
        </>
      ) : null}
      {chip ? (
        <div className="field" style={{ flex: '0 0 auto', paddingTop: 32 }}>
          {chip}
        </div>
      ) : null}
    </section>
  );
}

function SettingsFor({ target, kept, brand, onSaved, onRemoved, onCancel }: { target: Target; kept: Storefront | null; brand: string; onSaved(saved: Storefront): void; onRemoved?: () => void; onCancel(): void }) {
  const api = useBrandApi();
  const { product, scope } = target;
  const found = useLoad(
    (signal) =>
      api.get<Storefront>(
        '/api/brand/storefront',
        { product, kind: scope.kind, batch_no: scope.batch_no ?? '', from_serial: scope.from_serial ?? '', to_serial: scope.to_serial ?? '' },
        signal,
      ),
    [api, targetKey(target)],
  );
  if (found.error) return <ErrorNote message={found.error} onRetry={found.reload} />;
  if (!found.data) return <Loading />;
  return <Settings target={target} start={found.data} kept={kept} brand={brand} onSaved={onSaved} onRemoved={onRemoved} onCancel={onCancel} />;
}

const NOTHING: Target = { product: '', scope: { kind: 'product' } };

export default function ShopperScreen() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand } = useSession();
  const brand = viewBrand?.name ?? account?.brand_name ?? 'your brand';
  const [target, setTarget] = useState<Target>(NOTHING);
  const key = useDraftKey('screen');
  const [kept, setKept] = useState(() => readDraft<{ target: Target; settings: Storefront }>(key));
  const [goOn, setGoOn] = useState(false);
  const products = useLoad((signal) => api.get<ProductName[]>('/api/brand/product-names', undefined, signal), [api]);
  const saved = useLoad((signal) => api.get<Storefront[]>('/api/brand/storefronts', undefined, signal), [api]);
  const list = saved.data ?? [];
  const opened = list.find((row) => targetKey({ product: row.product_name, scope: row.scope }) === targetKey(target));
  const openSaved = (at: Target) => leaveSafely(() => setTarget(at));

  return (
    <>
      <PageHead
        title="Shopper screen"
        description="What shoppers see below the answer, after a scan that matches your records. Nothing is added until you switch it on."
      />
      <div className="stack">
        {products.error ? <ErrorNote message={products.error} onRetry={products.reload} /> : null}
        {kept && !target.product ? (
          <KeptNote
            onContinue={() => {
              setGoOn(true);
              setTarget(kept.target);
            }}
            onDrop={() => {
              clearDraft(key);
              setKept(null);
            }}
          >
            {`The shopper screen you were changing for ${kept.target.product} is still here.`}
          </KeptNote>
        ) : null}
        <PickTarget
          key={opened || goOn ? `pick-${targetKey(target)}` : 'picking'}
          target={target}
          products={products.data ?? []}
          chip={opened ? <Chip tone={stateOf(opened.state).tone}>{stateOf(opened.state).label}</Chip> : undefined}
          onChange={setTarget}
        />
        {products.data && products.data.length === 0 ? (
          <div className="panel">
            <Empty>There are no products yet. They appear here once the first print job is made.</Empty>
          </div>
        ) : null}

        {isComplete(target) ? (
          <SettingsFor
            key={`set-${targetKey(target)}`}
            target={target}
            kept={goOn && kept && targetKey(kept.target) === targetKey(target) ? kept.settings : null}
            brand={brand}
            onRemoved={opened && (() => {
              toast('Removed from your shopper screens.');
              setKept(null);
              setGoOn(false);
              setTarget(NOTHING);
              saved.reload();
            })}
            onCancel={() => {
              setKept(null);
              setTarget(NOTHING);
            }}
            onSaved={(result) => {
              toast(
                result.state === 'live'
                  ? `Saved. Shoppers who scan ${result.product_name} see it now.`
                  : result.state === 'demo'
                    ? 'Saved. Only the test scanner shows it.'
                    : 'Saved. It is off, so shoppers see nothing extra.',
              );
              setKept(null);
              setGoOn(false);
              setTarget(NOTHING);
              saved.reload();
            }}
          />
        ) : null}

        {saved.error ? <ErrorNote message={saved.error} onRetry={saved.reload} /> : null}
        {list.length > 0 ? (
          <section className="panel scroll" aria-labelledby="sf-list">
            <header>
              <h3 id="sf-list">Already set up</h3>
              {list.length > 1 ? <span className="muted">The narrowest one wins: a label before its batch, a batch before the whole product</span> : null}
            </header>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>For</th>
                  <th>Shows</th>
                  <th>Who sees it</th>
                </tr>
              </thead>
              <tbody>
                {list.map((row) => {
                  const at: Target = { product: row.product_name, scope: row.scope };
                  return (
                    <tr key={targetKey(at)} className="link" aria-selected={row === opened} onClick={() => openSaved(at)}>
                      <td>
                        <button
                          type="button"
                          className="row-link"
                          onClick={(e) => {
                            e.stopPropagation();
                            openSaved(at);
                          }}
                        >
                          {row.product_name}
                        </button>
                      </td>
                      <td>{scopeText(row.scope)}</td>
                      <td className="small">{blocksText(row)}</td>
                      <td>
                        <Chip tone={stateOf(row.state).tone}>{stateOf(row.state).label}</Chip>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ) : null}
      </div>
    </>
  );
}
