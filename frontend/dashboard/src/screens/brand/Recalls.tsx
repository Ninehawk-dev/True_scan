import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import ConfirmDialog from '../../components/ConfirmDialog';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import KeptNote from '../../components/KeptNote';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { clearDraft, readDraft } from '../../lib/draft';
import { formatDate, formatDateTime, formatNumber, plural, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { useDraftKey, useKeepDraft } from '../../lib/keepDraft';
import { useSession } from '../../lib/session';
import type { LabelRow, Recall, RecallAction, RecallScope, RecallSeverity } from '../../lib/types';
import { asContactLink, asWebLink } from '../../lib/links';
import { leaveSafely, useUnsaved } from '../../lib/unsaved';

const SEVERITIES: { value: RecallSeverity; label: string; note: string }[] = [
  { value: 'safety', label: 'Safety recall', note: 'Shoppers are told: Don’t use this product' },
  { value: 'quality', label: 'Quality notice', note: 'Shoppers are told that there is a notice about it' },
  { value: 'withdrawal', label: 'Withdrawn from sale', note: 'Shoppers are told that it is no longer sold' },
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

/** What the shopper holds, in the words of the recall: their pack, its batch or the product. */
const THING: Record<RecallScope['kind'], string> = { batch: 'batch', product: 'product', serials: 'pack' };

function headline(severity: RecallSeverity, kind: RecallScope['kind']): string {
  if (severity === 'safety') return "Don't use this product";
  return severity === 'quality' ? `A notice about this ${THING[kind]}` : `This ${THING[kind]} is no longer sold`;
}

/** What the shopper will see, drawn from the same wording the engine sends. */
function ShopperPreview({ severity, kind, reason, action, brand, scope, serial }: {
  severity: RecallSeverity; kind: RecallScope['kind']; reason: string; action: RecallAction; brand: string; scope: string; serial: string;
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
          <h3 style={{ marginTop: 6, fontSize: 18 }}>{headline(severity, kind)}</h3>
          <p className="small" style={{ marginTop: 8 }}>
            <b>Recalled</b>: {brand} has recalled this {THING[kind]}.
          </p>
          <p className="small" style={{ marginTop: 8 }}>{reason || 'Your reason appears here.'}</p>
          <p className="small" style={{ marginTop: 8 }}>
            <b>What to do:</b> {ACTION_WORDS[action].replace('{brand}', brand)}
          </p>
          <p className="small muted" style={{ marginTop: 8 }}>
            {scope ? `${scope} · ` : ''}your pack {serial} · recalled {formatDate(todayIso())}
          </p>
        </div>
        <p className="small muted">Product details follow below, as usual. No offer is shown on a recalled scan.</p>
      </div>
    </div>
  );
}

const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** Which labels a recall would cover, by the same rules the engine uses. */
function covers(scope: RecallScope, label: LabelRow): boolean {
  if (scope.kind === 'product') return same(label.product, scope.product_name);
  if (scope.kind === 'batch') return same(label.batch_no, scope.batch_no) && (!scope.product_name || same(label.product, scope.product_name));
  const serial = upper(label.serial);
  return Boolean(serial) && upper(scope.from_serial) <= serial && serial <= upper(scope.to_serial);
}

/** Codes are compared the way the engine does it: small and capital letters are the same. */
function upper(code: string | null | undefined): string {
  return (code ?? '').trim().toUpperCase();
}

interface Batch {
  key: string;
  /** Empty when the entry stands for every product that uses this batch number. */
  product: string;
  batch: string;
  labels: number;
}

/** Every batch there is, with its product and how many labels it has, so nobody types a batch number from memory. */
function batchesOf(labels: LabelRow[]): Batch[] {
  const found = new Map<string, Batch>();
  for (const l of labels) {
    if (!l.batch_no) continue;
    const key = JSON.stringify([l.product, l.batch_no]);
    const entry = found.get(key) ?? { key, product: l.product, batch: l.batch_no, labels: 0 };
    entry.labels += 1;
    found.set(key, entry);
  }
  const each = [...found.values()].sort((a, b) => a.product.localeCompare(b.product) || b.batch.localeCompare(a.batch));
  // The same batch number on several products can also be recalled as one.
  const shared = new Map<string, Batch[]>();
  for (const b of each) shared.set(b.batch, [...(shared.get(b.batch) ?? []), b]);
  const wide = [...shared.values()].filter((list) => list.length > 1).map((list): Batch => ({ key: JSON.stringify(['', list[0]?.batch]), product: '', batch: list[0]?.batch ?? '', labels: list.reduce((n, b) => n + b.labels, 0) }));
  return [...each, ...wide];
}

const safeLink = (value: string) => !value.trim() || /^(https:\/\/\S+|mailto:\S+|tel:\+?[\d\s-]+)$/.test(value.trim());

function NewRecall({ brandName, live, onDone, onCancel }: { brandName: string; live: Recall[]; onDone(recall: Recall, covered: number): void; onCancel(): void }) {
  const api = useBrandApi();
  const { account } = useSession();
  const [params] = useSearchParams();
  const askedSerial = params.get('serial') ?? '';
  const labels = useLoad((signal) => api.get<LabelRow[]>('/api/brand/labels', undefined, signal), [api]);
  const key = useDraftKey('recall');
  const empty = {
    severity: 'safety' as RecallSeverity,
    kind: (askedSerial && params.get('kind') !== 'batch' ? 'serials' : 'batch') as RecallScope['kind'],
    product_name: params.get('product') ?? '',
    batch_no: params.get('batch') ?? '',
    from_serial: askedSerial,
    to_serial: askedSerial,
    reason: '',
    action: 'return_refund' as RecallAction,
    contact_url: '',
    notice_url: '',
  };
  // A link from a label or a batch starts from that one; otherwise what was typed before comes back.
  const [kept, setKept] = useState(() => (askedSerial || params.get('batch') || params.get('product') ? null : readDraft<typeof empty>(key)));
  const [form, setForm] = useState(kept ?? empty);
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const create = useAction();
  const changed = Boolean(form.reason.trim() || form.contact_url.trim() || form.notice_url.trim());
  useUnsaved(changed);
  useKeepDraft(key, form, changed);
  const set = (changes: Partial<typeof form>) => setForm((now) => ({ ...now, ...changes }));

  const rows = useMemo(() => labels.data ?? [], [labels.data]);
  const batches = useMemo(() => batchesOf(rows), [rows]);
  const products = useMemo(() => [...new Set(rows.map((l) => l.product))].sort(), [rows]);

  // Coming from one label: its batch is filled in too, in case the whole batch has to go.
  useEffect(() => {
    const label = askedSerial ? rows.find((l) => l.serial === askedSerial) : undefined;
    if (label) setForm((now) => ({ ...now, product_name: now.product_name || label.product, batch_no: now.batch_no || (label.batch_no ?? '') }));
  }, [rows, askedSerial]);

  const scope: RecallScope =
    form.kind === 'batch'
      ? { kind: 'batch', batch_no: form.batch_no, product_name: form.product_name || null }
      : form.kind === 'product'
        ? { kind: 'product', product_name: form.product_name }
        : { kind: 'serials', from_serial: form.from_serial.trim(), to_serial: form.to_serial.trim() };
  const chosen = form.kind === 'batch' ? Boolean(form.batch_no) : form.kind === 'product' ? Boolean(form.product_name) : Boolean(scope.from_serial && scope.to_serial);
  const covered = chosen ? rows.filter((l) => covers(scope, l)) : [];
  const scanned = covered.filter((l) => l.scans > 0).length;
  const what =
    form.kind === 'batch'
      ? `batch ${form.batch_no}${form.product_name ? ` of ${form.product_name}` : ''}`
      : form.kind === 'product'
        ? `every batch of ${form.product_name}`
        : scope.from_serial === scope.to_serial
          ? `label ${scope.from_serial}`
          : `labels ${scope.from_serial} to ${scope.to_serial}`;

  const problems = {
    scope: !chosen
      ? form.kind === 'batch'
        ? 'Choose the batch.'
        : form.kind === 'product'
          ? 'Choose the product.'
          : 'Enter the code, or the first and last of the range.'
      : form.kind === 'serials' && upper(scope.from_serial) > upper(scope.to_serial)
        ? 'The first code must come before the last one.'
        : labels.data && covered.length === 0
          ? 'None of your labels match this. Check the code.'
          : null,
    reason: form.reason.trim().length < 10 ? 'Write one plain sentence on why, at least 10 letters.' : null,
    contact: safeLink(asContactLink(form.contact_url)) ? null : 'Enter a phone number, a mail address or a web address.',
    notice: !form.notice_url.trim() || /^https:\/\/\S+$/.test(asWebLink(form.notice_url)) ? null : 'Start it with https://',
  };

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (Object.values(problems).some(Boolean) || !labels.data) return showFirstProblem(event.currentTarget);
    create.setError(null);
    setAsking(true);
  }

  async function publish() {
    const made = await create.run(() =>
      api.post<Recall>('/api/brand/recalls', {
        severity: form.severity,
        scope,
        reason: form.reason.trim(),
        action: form.action,
        contact_url: asContactLink(form.contact_url) || null,
        notice_url: asWebLink(form.notice_url) || null,
      }),
    );
    if (!made) return; // refused: the question stays open and says why
    clearDraft(key);
    onDone(made, covered.length);
  }

  // A safety recall always comes first for the shopper, whatever is published after it.
  const ahead = asking && form.severity !== 'safety' ? live.filter((r) => r.severity === 'safety' && covered.some((l) => covers(r.scope, l))) : [];

  const batchKey = batches.find((b) => b.batch === form.batch_no && b.product === form.product_name)?.key ?? batches.find((b) => b.batch === form.batch_no && !form.product_name)?.key ?? '';
  const groups = [...products.map((p) => ({ title: p, list: batches.filter((b) => b.product === p) })), { title: 'Same batch number on several products', list: batches.filter((b) => !b.product) }].filter((g) => g.list.length > 0);

  return (
    <form className="panel grid split" style={{ gap: 14 }} onSubmit={submit} aria-labelledby="new-recall-title" noValidate>
      <div className="grid" style={{ gap: 12 }}>
        <h3 id="new-recall-title">New recall</h3>
        {kept ? (
          <KeptNote
            dropLabel="Start empty"
            onDrop={() => {
              clearDraft(key);
              setKept(null);
              setForm(empty);
            }}
          >
            What you typed earlier is still here.
          </KeptNote>
        ) : null}
        {labels.error ? <ErrorNote message={labels.error} onRetry={labels.reload} /> : null}
        <Field id="rc-sev" label="How serious" hint={SEVERITIES.find((s) => s.value === form.severity)?.note}>
          <select value={form.severity} onChange={(e) => set({ severity: e.target.value as RecallSeverity })}>
            {SEVERITIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field id="rc-kind" label="What it covers">
          <select value={form.kind} onChange={(e) => set({ kind: e.target.value as RecallScope['kind'] })}>
            <option value="batch">A batch</option>
            <option value="serials">One code, or a range of codes</option>
            <option value="product">Every batch of a product</option>
          </select>
        </Field>
        {form.kind === 'batch' ? (
          <Field id="rc-batch" label="Batch" error={tried && problems.scope}>
            <select
              value={batchKey}
              disabled={!labels.data}
              onChange={(e) => {
                const picked = batches.find((b) => b.key === e.target.value);
                set({ batch_no: picked?.batch ?? '', product_name: picked?.product ?? '' });
              }}
            >
              <option value="">{labels.data ? (batches.length ? 'Choose a batch…' : 'You have no batches yet') : 'Loading your batches…'}</option>
              {groups.map((g) => (
                <optgroup key={g.title} label={g.title}>
                  {g.list.map((b) => (
                    <option key={b.key} value={b.key}>
                      {b.batch} ({plural(b.labels, 'label')})
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
        ) : null}
        {form.kind === 'product' ? (
          <Field id="rc-product" label="Product" error={tried && problems.scope}>
            <select value={form.product_name} disabled={!labels.data} onChange={(e) => set({ product_name: e.target.value })}>
              <option value="">{labels.data ? 'Choose a product…' : 'Loading your products…'}</option>
              {products.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </Field>
        ) : null}
        {form.kind === 'serials' ? (
          <div className="inline">
            <Field id="rc-from" label="Code, or first of the range" error={tried && problems.scope}>
              <input
                className="mono"
                value={form.from_serial}
                onChange={(e) => set({ from_serial: e.target.value })}
                // On leaving the box, not on every key: otherwise the last box fills itself with the first letter.
                onBlur={() => !form.to_serial.trim() && set({ to_serial: form.from_serial.trim() })}
              />
            </Field>
            <Field id="rc-to" label="Last of the range" hint="Same code in both boxes recalls just that one.">
              <input className="mono" value={form.to_serial} onChange={(e) => set({ to_serial: e.target.value })} />
            </Field>
          </div>
        ) : null}
        {chosen && labels.data && covered.length > 0 ? (
          <p className="notice" role="status">
            This covers <b>{plural(covered.length, 'label')}</b>
            {scanned ? `, ${formatNumber(scanned)} of them already scanned` : ''}.
          </p>
        ) : null}
        <Field id="rc-reason" label="Why, in one plain sentence" error={tried && problems.reason} hint={`${form.reason.length}/200 · shown to shoppers as your words`}>
          <textarea maxLength={200} value={form.reason} onChange={(e) => set({ reason: e.target.value })} placeholder="Some bottles in this batch may have a loose cap seal." />
        </Field>
        <Field id="rc-action" label="What shoppers should do">
          <select value={form.action} onChange={(e) => set({ action: e.target.value as RecallAction })}>
            {ACTIONS.map((a) => (
              <option key={a.value} value={a.value}>
                {a.label}
              </option>
            ))}
          </select>
        </Field>
        <div className="inline">
          <Field id="rc-contact" label="How to reach you" optional error={tried && problems.contact}>
            <input className="mono" value={form.contact_url} onChange={(e) => set({ contact_url: e.target.value })} placeholder="Phone, mail or web address" />
          </Field>
          <Field id="rc-notice" label="Full notice link" optional error={tried && problems.notice}>
            <input className="mono" value={form.notice_url} onChange={(e) => set({ notice_url: e.target.value })} placeholder="https://" />
          </Field>
        </div>
        <FormError message={asking ? null : create.error} />
        <div className="actions">
          <button type="submit" className="btn primary" disabled={!labels.data}>
            Publish recall
          </button>
          <button
            type="button"
            className="btn"
            onClick={() =>
              leaveSafely(() => {
                clearDraft(key);
                onCancel();
              })
            }
          >
            Cancel
          </button>
        </div>
        <p className="small muted">You are asked once more before it goes out. Every recall and change is kept on record.</p>
      </div>
      <ShopperPreview
        severity={form.severity}
        kind={form.kind}
        reason={form.reason}
        action={form.action}
        brand={brandName}
        scope={!chosen ? '' : form.kind === 'batch' ? `batch ${form.batch_no}` : form.kind === 'product' ? form.product_name : scope.from_serial === scope.to_serial ? `code ${scope.from_serial}` : `serials ${scope.from_serial} to ${scope.to_serial}`}
        serial={(form.kind === 'serials' && form.from_serial.trim()) || covered[0]?.serial || 'SN-000123'}
      />
      {asking ? (
        <ConfirmDialog
          title={`Recall ${plural(covered.length, 'label')}?`}
          confirmLabel="Publish recall"
          busyLabel="Publishing…"
          danger
          busy={create.busy}
          error={create.error}
          onCancel={() => setAsking(false)}
          onConfirm={() => void publish()}
        >
          <p>
            This covers <b>{what}</b>. Every shopper who scans one of these labels sees “{headline(form.severity, form.kind)}” straight away.
          </p>
          {ahead.map((r) => (
            <p key={r.id} className="notice warn">
              {coversText(r)} has a live Safety recall. Shoppers with those packs keep seeing that one.
            </p>
          ))}
          <p>
            You can close the recall later. It stays on record.
            {account?.role === 'godmode' ? ' It is published in this brand’s name.' : ''}
          </p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}

/** "batch FH-301 · Forest Honey": what a recall covers, with the product when the label of it leaves that out. */
function coversText(r: Recall): string {
  const product = r.scope.product_name;
  return product && !r.scope_label.toLowerCase().includes(product.toLowerCase()) ? `${r.scope_label} · ${product}` : r.scope_label;
}

export default function Recalls() {
  const api = useBrandApi();
  const toast = useToast();
  const { account, viewBrand, isBrandAdmin } = useSession();
  const brandName = viewBrand?.name ?? account?.brand_name ?? 'your brand';
  const [params, setParams] = useSearchParams();
  const recalls = useLoad((signal) => api.get<Recall[]>('/api/brand/recalls', undefined, signal), [api]);
  const open = isBrandAdmin && ['new', 'serial', 'batch'].some((key) => params.get(key));
  const [changing, setChanging] = useState<{ recall: Recall; to: 'active' | 'closed' } | null>(null);
  const change = useAction();

  const close = () => setParams({}, { replace: true });

  async function setStatus(recall: Recall, status: 'active' | 'closed') {
    const updated = await change.run(() => api.patch<Recall>(`/api/brand/recalls/${recall.id}`, { status }));
    if (!updated) return;
    recalls.setData((list) => (list ?? []).map((r) => (r.id === updated.id ? updated : r)));
    setChanging(null);
    toast(status === 'closed' ? 'Recall closed. Shoppers no longer see it' : 'Recall is live again');
  }

  const list = recalls.data ?? [];

  return (
    <>
      <PageHead
        title="Recalls"
        description="Tell shoppers a batch or a single code has been recalled. They see it the moment they scan, above everything else."
        actions={
          isBrandAdmin && !open ? (
            <button type="button" className="btn primary" onClick={() => setParams({ new: '1' })}>
              New recall
            </button>
          ) : undefined
        }
      />
      <div className="stack">
        {open ? (
          <NewRecall
            brandName={brandName}
            live={list.filter((r) => r.status === 'active')}
            onCancel={close}
            onDone={(made, covered) => {
              recalls.setData((rows) => [{ ...made, labels: made.labels ?? covered }, ...(rows ?? [])]);
              close();
              toast(`Recall published. It covers ${plural(covered, 'label')}`);
            }}
          />
        ) : null}

        {isBrandAdmin ? null : <p className="small muted">Only a brand admin can publish or close a recall.</p>}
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
                    <td className="wrap narrow">
                      {coversText(r)}
                      {r.labels !== undefined ? <div className="small muted">{plural(r.labels, 'label')}</div> : null}
                    </td>
                    <td>
                      <Chip tone={r.severity === 'safety' ? 'bad' : r.severity === 'quality' ? 'warn' : 'neutral'}>
                        {SEVERITIES.find((s) => s.value === r.severity)?.label}
                      </Chip>
                    </td>
                    <td className="wrap">{r.reason}</td>
                    <td>{formatDate(r.recalled_on)}</td>
                    <td className="num">{formatNumber(r.seen)}</td>
                    <td>
                      <Chip tone={r.status === 'active' ? 'bad' : 'neutral'}>{r.status === 'active' ? 'Live' : 'Closed'}</Chip>
                      {r.closed_at ? <div className="small muted">{formatDateTime(r.closed_at)}</div> : null}
                    </td>
                    <td>
                      {isBrandAdmin ? (
                        <button
                          type="button"
                          className="btn small"
                          onClick={() => {
                            change.setError(null);
                            setChanging({ recall: r, to: r.status === 'active' ? 'closed' : 'active' });
                          }}
                        >
                          {r.status === 'active' ? 'Close recall' : 'Reopen'}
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
      {changing ? (
        <ConfirmDialog
          title={changing.to === 'closed' ? 'Close this recall?' : 'Show this recall again?'}
          confirmLabel={changing.to === 'closed' ? 'Close recall' : 'Show it again'}
          busyLabel="Saving…"
          careful
          busy={change.busy}
          error={change.error}
          onCancel={() => setChanging(null)}
          onConfirm={() => void setStatus(changing.recall, changing.to)}
        >
          <p>
            {changing.to === 'closed'
              ? `Shoppers who scan ${coversText(changing.recall)} will no longer be told. The recall stays on record, and you can show it again.`
              : `Shoppers who scan ${coversText(changing.recall)} will be told again, straight away.`}
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
