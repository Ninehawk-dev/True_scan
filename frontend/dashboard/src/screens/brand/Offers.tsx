import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import KeptNote from '../../components/KeptNote';
import RowMenu from '../../components/RowMenu';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast, type Tone } from '../../components/ui';
import { errorText } from '../../lib/api';
import { clearDraft, readDraft } from '../../lib/draft';
import { formatDate, formatNumber, formatPercent, plural, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useDraftKey, useKeepDraft } from '../../lib/keepDraft';
import { useSession } from '../../lib/session';
import type { Offer, ProductName } from '../../lib/types';
import { asWebLink } from '../../lib/links';
import { leaveSafely, useUnsaved } from '../../lib/unsaved';

interface Draft {
  headline: string;
  message: string;
  coupon_code: string;
  cta_url: string;
  starts_on: string;
  ends_on: string;
  product_names: string[];
  active: boolean;
}

const blankDraft = (): Draft => ({
  headline: '',
  message: '',
  coupon_code: '',
  cta_url: '',
  starts_on: todayIso(),
  ends_on: todayIso(30),
  product_names: [],
  active: true,
});

const fromOffer = (o: Offer): Draft => ({
  headline: o.headline,
  message: o.message ?? '',
  coupon_code: o.coupon_code ?? '',
  cta_url: o.cta_url ?? '',
  starts_on: o.starts_on,
  ends_on: o.ends_on,
  product_names: o.product_names ?? [],
  active: o.active,
});

export function offerState(o: { active: boolean; starts_on: string; ends_on: string }, today = todayIso()): { label: string; tone: Tone } {
  if (!o.active) return { label: 'Paused', tone: 'neutral' };
  if (today < o.starts_on) return { label: 'Scheduled', tone: 'warn' };
  if (today > o.ends_on) return { label: 'Ended', tone: 'neutral' };
  return { label: 'Live', tone: 'ok' };
}

/** True when newer live offers cover every product of this live one, so no shopper ever sees it. */
export function isCovered(offer: Offer, all: Offer[]): boolean {
  const newer = all.filter((o) => o.id !== offer.id && offerState(o).label === 'Live' && (o.created_at > offer.created_at || (o.created_at === offer.created_at && o.id > offer.id)));
  if (newer.some((o) => o.product_names.length === 0)) return true;
  return offer.product_names.length > 0 && offer.product_names.every((name) => newer.some((o) => o.product_names.includes(name)));
}

/** What shoppers get from an offer with these dates and this switch. */
function seenBy(o: { active: boolean; starts_on: string; ends_on: string }): string {
  const { label } = offerState(o);
  if (label === 'Live') return 'Shoppers see it now.';
  if (label === 'Scheduled') return `Shoppers see it from ${formatDate(o.starts_on)}.`;
  return label === 'Ended' ? "Its last day has passed, so shoppers don't see it." : "It is paused, so shoppers don't see it.";
}

const orNull = (text: string) => (text.trim() ? text.trim() : null);

/** Making an offer or changing one. The phone beside it shows every change as it is typed. */
function OfferForm({ offer, products, draft, setDraft, onSaved, onCancel }: { offer: Offer | null; products: string[]; draft: Draft; setDraft(draft: Draft): void; onSaved(saved: Offer): void; onCancel(): void }) {
  const api = useBrandApi();
  const start = useMemo(() => JSON.stringify(offer ? fromOffer(offer) : blankDraft()), [offer]);
  const [tried, setTried] = useState(false);
  const save = useAction();
  const form = useRef<HTMLFormElement>(null);
  const set = (changes: Partial<Draft>) => setDraft({ ...draft, ...changes });
  const changed = JSON.stringify(draft) !== start;
  useUnsaved(changed);
  const key = useDraftKey('offer');
  useKeepDraft(key, { id: offer?.id ?? null, draft }, changed);
  // It opens above the list, which can be far up from the row that was pressed.
  // The braces matter: newer browsers return a promise from scrollIntoView, and an effect must not return one.
  useEffect(() => {
    form.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const problems = {
    headline: draft.headline.trim() ? null : 'Write a headline.',
    starts: draft.starts_on ? null : 'Choose the first day.',
    ends: !draft.ends_on ? 'Choose the last day.' : draft.ends_on < draft.starts_on ? 'The last day must not be before the first day.' : null,
    link: draft.cta_url.trim() && !/^https:\/\/\S+$/.test(asWebLink(draft.cta_url)) ? 'Start it with https://' : null,
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean)) return showFirstProblem(form.current);
    const body = {
      headline: draft.headline.trim(),
      message: orNull(draft.message),
      coupon_code: orNull(draft.coupon_code),
      cta_url: orNull(asWebLink(draft.cta_url)),
      starts_on: draft.starts_on,
      ends_on: draft.ends_on,
      product_names: draft.product_names,
      active: draft.active,
    };
    const saved = await save.run(() => (offer ? api.patch<Offer>(`/api/brand/offers/${offer.id}`, body) : api.post<Offer>('/api/brand/offers', body)));
    if (!saved) return;
    clearDraft(key);
    onSaved(saved);
  }

  // An offer may name a product that has no labels any more; it stays in the list so it can be unticked.
  const names = [...new Set([...products, ...draft.product_names])];

  return (
    <form ref={form} className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="offer-form-title" noValidate>
      <header style={{ margin: 0 }}>
        <h3 id="offer-form-title">{offer ? 'Edit offer' : 'New offer'}</h3>
        {offer ? <Chip tone={offerState(offer).tone}>{offerState(offer).label}</Chip> : null}
      </header>
      <Field id="of-head" label="Headline" error={tried && problems.headline} hint={`${draft.headline.length}/80`}>
        <input autoFocus maxLength={80} value={draft.headline} onChange={(e) => set({ headline: e.target.value })} placeholder="e.g. 10% off your next order" />
      </Field>
      <Field id="of-body" label="Message" optional hint={`${draft.message.length}/240`}>
        <textarea maxLength={240} value={draft.message} onChange={(e) => set({ message: e.target.value })} />
      </Field>
      <div className="inline">
        <Field id="of-code" label="Coupon code" optional>
          <input className="mono" maxLength={40} value={draft.coupon_code} onChange={(e) => set({ coupon_code: e.target.value })} />
        </Field>
        <Field id="of-link" label="Button link" optional error={tried && problems.link}>
          <input className="mono" type="url" maxLength={300} value={draft.cta_url} onChange={(e) => set({ cta_url: e.target.value })} onBlur={() => draft.cta_url.trim() && set({ cta_url: asWebLink(draft.cta_url) })} placeholder="https://" />
        </Field>
      </div>
      <div className="inline">
        <Field id="of-start" label="First day" error={tried && problems.starts}>
          <input type="date" value={draft.starts_on} onChange={(e) => set({ starts_on: e.target.value })} />
        </Field>
        <Field id="of-end" label="Last day" error={tried && problems.ends}>
          <input type="date" value={draft.ends_on} min={draft.starts_on} onChange={(e) => set({ ends_on: e.target.value })} />
        </Field>
      </div>
      <fieldset className="grid" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
        <legend className="small" style={{ fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
          Show after scans of
        </legend>
        <label className="check" htmlFor="of-all">
          <input id="of-all" type="checkbox" checked={draft.product_names.length === 0} onChange={() => set({ product_names: [] })} />
          All products
        </label>
        {names.map((name, i) => (
          <label key={name} className="check" htmlFor={`of-product-${i}`}>
            <input
              id={`of-product-${i}`}
              type="checkbox"
              checked={draft.product_names.includes(name)}
              onChange={(e) => set({ product_names: e.target.checked ? [...draft.product_names, name] : draft.product_names.filter((n) => n !== name) })}
            />
            {name}
          </label>
        ))}
      </fieldset>
      <label className="check" htmlFor="of-active">
        <input id="of-active" type="checkbox" checked={draft.active} onChange={(e) => set({ active: e.target.checked })} />
        <span>
          Switched on
          <br />
          <span className="small muted">{draft.active ? 'Untick it to pause the offer without deleting it.' : "Paused: shoppers don't see it until you tick this."}</span>
        </span>
      </label>
      <FormError message={save.error} />
      <div className="actions">
        <button type="submit" className="btn primary" disabled={save.busy}>
          {save.busy ? 'Saving…' : offer ? 'Save offer' : 'Create offer'}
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
      </div>
    </form>
  );
}

export default function Offers() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? 'Your brand';
  const offers = useLoad((signal) => api.get<Offer[]>('/api/brand/offers', undefined, signal), [api]);
  // Without the names an offer can still be made, for all products.
  const products = useLoad((signal) => api.get<ProductName[]>('/api/brand/product-names', undefined, signal).catch(() => []), [api]);
  const [editing, setEditing] = useState<Offer | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [deleting, setDeleting] = useState<Offer | null>(null);
  const key = useDraftKey('offer');
  const [kept, setKept] = useState(() => readDraft<{ id: number | null; draft: Draft }>(key));
  const remove = useAction();
  const list = offers.data ?? [];
  const preview = editing !== null ? draft : list.find((o) => offerState(o).label === 'Live' && !isCovered(o, list)) ?? null;

  // Opening another offer while one is half written asks first.
  function open(target: Offer | 'new') {
    leaveSafely(() => {
      setKept(null);
      setDraft(target === 'new' ? blankDraft() : fromOffer(target));
      setEditing(target);
    });
  }

  function goOn() {
    if (!kept) return;
    const offer = list.find((o) => o.id === kept.id);
    setDraft(kept.draft);
    setEditing(offer ?? 'new');
    setKept(null);
  }

  async function switchTo(offer: Offer, active: boolean) {
    try {
      const saved = await api.patch<Offer>(`/api/brand/offers/${offer.id}`, { active });
      offers.setData((items) => (items ?? []).map((o) => (o.id === saved.id ? saved : o)));
      toast(active ? `Offer switched on. ${seenBy(saved)}` : 'Offer paused. Shoppers no longer see it.');
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const done = await remove.run(async () => {
      await api.del(`/api/brand/offers/${deleting.id}`);
      return true;
    });
    if (!done) return;
    offers.setData((items) => (items ?? []).filter((o) => o.id !== deleting.id));
    if (editing !== 'new' && editing?.id === deleting.id) setEditing(null);
    setDeleting(null);
    toast('Offer deleted');
  }

  return (
    <>
      <PageHead
        title="Offers & ads"
        description="Shown to shoppers under the answer, after a scan that matches your records. Never after one that doesn't match, and never on a recalled or expired pack."
        actions={
          <button type="button" className="btn primary" onClick={() => open('new')}>
            New offer
          </button>
        }
      />
      <div className="grid split">
        <div className="stack">
          {kept && offers.data ? (
            <KeptNote
              onContinue={goOn}
              onDrop={() => {
                clearDraft(key);
                setKept(null);
              }}
            >
              {`An offer you were writing is still here${kept.draft.headline.trim() ? `: “${kept.draft.headline.trim()}”` : ''}.`}
            </KeptNote>
          ) : null}
          {editing !== null ? (
            <OfferForm
              key={editing === 'new' ? 'new' : editing.id}
              offer={editing === 'new' ? null : editing}
              products={(products.data ?? []).map((p) => p.name)}
              draft={draft}
              setDraft={setDraft}
              onCancel={() => setEditing(null)}
              onSaved={(saved) => {
                offers.setData((items) => (editing === 'new' ? [saved, ...(items ?? [])] : (items ?? []).map((o) => (o.id === saved.id ? saved : o))));
                toast(`${editing === 'new' ? 'Offer created' : 'Offer saved'}. ${seenBy(saved)}`);
                setEditing(null);
              }}
            />
          ) : null}

          <section className="panel scroll" aria-labelledby="offers-title">
            <header>
              <h3 id="offers-title">Your offers</h3>
              {list.length > 1 ? <span className="muted">When two live offers fit a product, shoppers see the newer one</span> : null}
            </header>
            {offers.error ? <ErrorNote message={offers.error} onRetry={offers.reload} /> : null}
            {offers.loading && !offers.data ? <Loading /> : null}
            {offers.data && list.length === 0 ? <Empty>No offers yet. An offer thanks shoppers for checking their pack.</Empty> : null}
            {list.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Offer</th>
                    <th>Status</th>
                    <th>Runs</th>
                    <th>Results</th>
                    <th>
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((o) => {
                    const state = offerState(o);
                    return (
                      <tr key={o.id} className="link" aria-selected={editing !== 'new' && editing?.id === o.id} onClick={() => open(o)}>
                        <td className="wrap narrow">
                          <button
                            type="button"
                            className="row-link"
                            onClick={(e) => {
                              e.stopPropagation();
                              open(o);
                            }}
                          >
                            {o.headline}
                          </button>
                          <div className="small muted">{o.product_names.length ? o.product_names.join(', ') : 'All products'}</div>
                        </td>
                        <td>
                          <Chip tone={state.tone}>{state.label}</Chip>
                          {state.label === 'Live' && isCovered(o, list) ? (
                            <div className="small muted" style={{ whiteSpace: 'normal', minWidth: 130 }}>
                              Not shown: a newer offer covers the same products
                            </div>
                          ) : null}
                        </td>
                        <td>
                          {formatDate(o.starts_on)}
                          <div className="small muted">to {formatDate(o.ends_on)}</div>
                        </td>
                        <td>
                          <div>shown {formatNumber(o.views)} {o.views === 1 ? 'time' : 'times'}</div>
                          {plural(o.clicks, 'click')} <span className="muted small">{formatPercent(o.clicks, o.views)}</span>
                          <div>
                            {plural(o.copies, 'code')} copied <span className="muted small">{formatPercent(o.copies, o.views)}</span>
                          </div>
                        </td>
                        <td>
                          <RowMenu
                            label={`Actions for ${o.headline}`}
                            items={[
                              { label: 'Edit', onSelect: () => open(o) },
                              o.active ? { label: 'Pause', onSelect: () => void switchTo(o, false) } : { label: 'Switch on', onSelect: () => void switchTo(o, true) },
                              {
                                label: 'Delete',
                                danger: true,
                                onSelect: () => {
                                  remove.setError(null);
                                  setDeleting(o);
                                },
                              },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          </section>
        </div>

        <aside className="stack" aria-label="Shopper preview">
          <div className="phone">
            <div className="bar">
              <span>Shopper's phone</span>
              <span>Preview</span>
            </div>
            <div className="body">
              <div style={{ textAlign: 'center', display: 'grid', gap: 6 }}>
                <div className="tick" aria-hidden="true">
                  ✓
                </div>
                <h3 style={{ color: 'var(--ok)', fontSize: 18 }}>Registered</h3>
              </div>
              {preview ? (
                <div className="panel" style={{ display: 'grid', gap: 6, borderColor: 'var(--line-strong)' }}>
                  <span className="small muted">Offer from {brandName} · Ad</span>
                  <b>{preview.headline || 'Your headline'}</b>
                  {preview.message ? <span className="small">{preview.message}</span> : null}
                  {preview.coupon_code ? <span className="coupon">{preview.coupon_code}</span> : null}
                  {preview.cta_url ? <span className="btn primary block">Shop now</span> : null}
                </div>
              ) : (
                <p className="small muted" style={{ textAlign: 'center' }}>
                  No live offer: shoppers see only the product details.
                </p>
              )}
            </div>
          </div>
          <p className="small muted">Shown, clicks and copies are counted anonymously. Shoppers are never identified.</p>
        </aside>
      </div>
      {deleting ? (
        <ConfirmDialog
          title="Delete this offer?"
          confirmLabel="Delete offer"
          busyLabel="Deleting…"
          danger
          busy={remove.busy}
          error={remove.error}
          onCancel={() => setDeleting(null)}
          onConfirm={() => void confirmDelete()}
        >
          <p>
            Shoppers stop seeing <b>{deleting.headline}</b> straight away, and its numbers are gone for good. To stop it for a while, pause it instead.
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
