import { useState, type FormEvent } from 'react';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast, type Tone } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate, formatNumber, formatPercent, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Offer, ProductGroup } from '../../lib/types';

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

const orNull = (text: string) => (text.trim() ? text.trim() : null);

export default function Offers() {
  const api = useBrandApi();
  const toast = useToast();
  const { can, account, viewBrand } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? 'Your brand';
  const canSeeProducts = can('labels');
  const offers = useLoad((signal) => api.get<Offer[]>('/api/brand/offers', undefined, signal), [api]);
  const products = useLoad(
    (signal) => (canSeeProducts ? api.get<ProductGroup[]>('/api/brand/products', undefined, signal).catch(() => []) : Promise.resolve([])),
    [api, canSeeProducts],
  );
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const save = useAction();
  const list = offers.data ?? [];
  const current = typeof editing === 'number' ? list.find((o) => o.id === editing) : undefined;
  const preview = editing !== null ? draft : list.find((o) => offerState(o).label === 'Live') ?? null;

  const problem = !draft.headline.trim()
    ? 'Add a headline.'
    : draft.ends_on < draft.starts_on
      ? 'The end date must not be before the start date.'
      : draft.cta_url.trim() && !/^https:\/\/\S+$/.test(draft.cta_url.trim())
        ? 'Button links must start with https://'
        : null;

  function open(target: Offer | 'new') {
    save.setError(null);
    if (target === 'new') {
      setDraft(blankDraft());
      setEditing('new');
    } else {
      setDraft(fromOffer(target));
      setEditing(target.id);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const body = {
      headline: draft.headline.trim(),
      message: orNull(draft.message),
      coupon_code: orNull(draft.coupon_code),
      cta_url: orNull(draft.cta_url),
      starts_on: draft.starts_on,
      ends_on: draft.ends_on,
      product_names: draft.product_names,
      active: draft.active,
    };
    const saved = await save.run(() => (editing === 'new' ? api.post<Offer>('/api/brand/offers', body) : api.patch<Offer>(`/api/brand/offers/${editing}`, body)));
    if (!saved) return;
    offers.setData((items) => [saved, ...(items ?? []).filter((o) => o.id !== saved.id)]);
    setEditing(saved.id);
    toast(editing === 'new' ? 'Offer created' : 'Offer saved');
  }

  async function remove(offer: Offer) {
    if (!window.confirm(`Delete "${offer.headline}"? Shoppers stop seeing it straight away.`)) return;
    try {
      await api.del(`/api/brand/offers/${offer.id}`);
      offers.setData((items) => (items ?? []).filter((o) => o.id !== offer.id));
      setEditing(null);
      toast('Offer deleted');
    } catch (err) {
      toast(errorText(err));
    }
  }

  const productNames = (products.data ?? []).map((p) => p.name);

  return (
    <>
      <PageHead
        title="Offers & ads"
        description={'Shown to shoppers on the "Genuine product" screen after a successful scan. Never after "Could not verify".'}
        actions={
          <button type="button" className="btn primary" onClick={() => open('new')}>
            New offer
          </button>
        }
      />
      <div className="grid split">
        <div className="stack">
          <section className="panel scroll" aria-labelledby="offers-title">
            <header>
              <h3 id="offers-title">Your offers</h3>
              <span className="muted">The newest live offer that matches the product is shown</span>
            </header>
            {offers.error ? <ErrorNote message={offers.error} onRetry={offers.reload} /> : null}
            {offers.loading && !offers.data ? <Loading /> : null}
            {offers.data && list.length === 0 ? <Empty>No offers yet. Create one to reward shoppers who buy genuine.</Empty> : null}
            {list.length > 0 ? (
              <table>
                <thead>
                  <tr>
                    <th>Offer</th>
                    <th>Status</th>
                    <th>Runs</th>
                    <th>Shown</th>
                    <th>Clicks</th>
                    <th>Codes copied</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((o) => {
                    const state = offerState(o);
                    return (
                      <tr key={o.id} className="link" aria-selected={editing === o.id} onClick={() => open(o)}>
                        <td>
                          <b>{o.headline}</b>
                          <div className="small muted">{o.product_names.length ? o.product_names.join(', ') : 'All products'}</div>
                        </td>
                        <td>
                          <Chip tone={state.tone}>{state.label}</Chip>
                        </td>
                        <td>
                          {formatDate(o.starts_on)} – {formatDate(o.ends_on)}
                        </td>
                        <td className="num">{formatNumber(o.views)}</td>
                        <td className="num">
                          {formatNumber(o.clicks)} <span className="muted small">{formatPercent(o.clicks, o.views)}</span>
                        </td>
                        <td className="num">
                          {formatNumber(o.copies)} <span className="muted small">{formatPercent(o.copies, o.views)}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            ) : null}
          </section>

          {editing !== null ? (
            <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="offer-form-title">
              <header style={{ margin: 0 }}>
                <h3 id="offer-form-title">{editing === 'new' ? 'New offer' : 'Edit offer'}</h3>
                {current ? <Chip tone={offerState(current).tone}>{offerState(current).label}</Chip> : null}
              </header>
              <div className="field">
                <label htmlFor="of-head">Headline</label>
                <input id="of-head" maxLength={80} value={draft.headline} onChange={(e) => setDraft({ ...draft, headline: e.target.value })} placeholder="e.g. 10% off your next order" />
              </div>
              <div className="field">
                <label htmlFor="of-body">Message</label>
                <textarea id="of-body" maxLength={240} value={draft.message} onChange={(e) => setDraft({ ...draft, message: e.target.value })} />
              </div>
              <div className="inline">
                <div className="field">
                  <label htmlFor="of-code">Coupon code</label>
                  <input id="of-code" className="mono" maxLength={40} value={draft.coupon_code} onChange={(e) => setDraft({ ...draft, coupon_code: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="of-link">Button link</label>
                  <input id="of-link" className="mono" type="url" maxLength={300} value={draft.cta_url} onChange={(e) => setDraft({ ...draft, cta_url: e.target.value })} placeholder="https://" />
                </div>
              </div>
              <div className="inline">
                <div className="field">
                  <label htmlFor="of-start">Starts</label>
                  <input id="of-start" type="date" value={draft.starts_on} onChange={(e) => setDraft({ ...draft, starts_on: e.target.value })} />
                </div>
                <div className="field">
                  <label htmlFor="of-end">Ends</label>
                  <input id="of-end" type="date" value={draft.ends_on} onChange={(e) => setDraft({ ...draft, ends_on: e.target.value })} />
                </div>
              </div>
              <fieldset className="grid" style={{ border: 0, padding: 0, margin: 0, gap: 6 }}>
                <legend className="small" style={{ fontWeight: 600, color: 'var(--ink-2)', marginBottom: 4 }}>
                  Show after scans of
                </legend>
                <label className="check" htmlFor="of-all">
                  <input id="of-all" type="checkbox" checked={draft.product_names.length === 0} onChange={() => setDraft({ ...draft, product_names: [] })} />
                  All products
                </label>
                {productNames.map((name, i) => (
                  <label key={name} className="check" htmlFor={`of-product-${i}`}>
                    <input
                      id={`of-product-${i}`}
                      type="checkbox"
                      checked={draft.product_names.includes(name)}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          product_names: e.target.checked ? [...draft.product_names, name] : draft.product_names.filter((n) => n !== name),
                        })
                      }
                    />
                    {name}
                  </label>
                ))}
              </fieldset>
              <label className="check" htmlFor="of-active">
                <input id="of-active" type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
                Active (untick to pause without deleting)
              </label>
              {save.error ? (
                <p className="notice error" role="alert">
                  {save.error}
                </p>
              ) : null}
              <div className="actions">
                <button type="submit" className="btn primary" disabled={save.busy || Boolean(problem)}>
                  {save.busy ? 'Saving…' : editing === 'new' ? 'Create offer' : 'Save offer'}
                </button>
                <button type="button" className="btn" onClick={() => setEditing(null)}>
                  Close
                </button>
                {current ? (
                  <button type="button" className="btn danger" onClick={() => void remove(current)}>
                    Delete
                  </button>
                ) : null}
                {problem ? <span className="small muted">{problem}</span> : null}
              </div>
            </form>
          ) : null}
        </div>

        <aside className="stack" aria-label="Shopper preview">
          <div className="phone">
            <div className="bar">
              <span>Shopper's phone</span>
              <span>truescan-verify</span>
            </div>
            <div className="body">
              <div style={{ textAlign: 'center', display: 'grid', gap: 6 }}>
                <div className="tick" aria-hidden="true">
                  ✓
                </div>
                <h3 style={{ color: 'var(--ok)', fontSize: 18 }}>Genuine product</h3>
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
    </>
  );
}
