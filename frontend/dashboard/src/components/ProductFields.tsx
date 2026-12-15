import type { ChangeEvent } from 'react';
import type { ProductDetails } from '../lib/types';

export function emptyProduct(brand = ''): ProductDetails {
  return { name: '', brand, volume: '', batch_no: '', mfg_date: '', expiry_date: '', mrp: '', origin: 'India', description: '', fssai_license: '' };
}

const blank = (value?: string | null) => (value && value.trim() ? value.trim() : null);

export function productPayload(p: ProductDetails): Record<string, string | null> {
  return {
    name: p.name.trim(),
    brand: p.brand.trim(),
    volume: blank(p.volume),
    batch_no: p.batch_no.trim(),
    mfg_date: p.mfg_date,
    expiry_date: p.expiry_date,
    mrp: blank(p.mrp),
    origin: p.origin.trim(),
    description: p.description.trim(),
    fssai_license: blank(p.fssai_license),
  };
}

/** The required details, in the order a person fills them, with the words used when one is missing. */
const REQUIRED: { key: keyof ProductDetails; label: string }[] = [
  { key: 'name', label: 'the product name' },
  { key: 'brand', label: 'the brand' },
  { key: 'batch_no', label: 'the batch number' },
  { key: 'mfg_date', label: 'the manufactured date' },
  { key: 'expiry_date', label: 'the expiry date' },
  { key: 'origin', label: 'the country of origin' },
  { key: 'description', label: 'the description' },
];

/** Every problem with the product details, each tied to its field. Empty when it is ready to send. */
export function productProblems(p: ProductDetails): Partial<Record<keyof ProductDetails, string>> {
  const found: Partial<Record<keyof ProductDetails, string>> = {};
  for (const { key, label } of REQUIRED) {
    const value = p[key];
    if (!value || !String(value).trim()) found[key] = `Enter ${label}.`;
  }
  if (!found.mfg_date && !found.expiry_date && p.expiry_date < p.mfg_date) {
    found.expiry_date = 'The expiry date must not be before the manufacturing date.';
  }
  const fssai = blank(p.fssai_license);
  if (fssai && !/^\d{14}$/.test(fssai)) found.fssai_license = 'FSSAI licence numbers are 14 digits.';
  return found;
}

/** The first problem as one sentence, for places that show a single line. */
export function productProblem(p: ProductDetails): string | null {
  const found = productProblems(p);
  const first = [...REQUIRED.map((r) => r.key), 'fssai_license' as const].find((key) => found[key]);
  return first ? found[first] ?? null : null;
}

interface Props {
  value: ProductDetails;
  onChange(value: ProductDetails): void;
  idPrefix: string;
  /** `product` is what stays the same between batches, `batch` is what changes; `all` is both. */
  part?: 'all' | 'product' | 'batch';
  /** A message to show under a field, such as one returned by the server's check. */
  errors?: Partial<Record<keyof ProductDetails, string>>;
  legend?: string;
}

export default function ProductFields({ value, onChange, idPrefix, part = 'all', errors = {}, legend }: Props) {
  const bind = (key: keyof ProductDetails) => ({
    id: `${idPrefix}-${key}`,
    value: value[key] ?? '',
    'aria-invalid': errors[key] ? true : undefined,
    'aria-describedby': errors[key] ? `${idPrefix}-${key}-err` : undefined,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [key]: e.target.value }),
  });
  const err = (key: keyof ProductDetails) =>
    errors[key] ? (
      <span id={`${idPrefix}-${key}-err`} className="field-error" role="alert">
        {errors[key]}
      </span>
    ) : null;
  const showProduct = part !== 'batch';
  const showBatch = part !== 'product';
  return (
    <fieldset className="grid" style={{ border: 0, padding: 0, margin: 0, gap: 10 }}>
      <legend className="small" style={{ fontWeight: 600, color: 'var(--ink-2)', marginBottom: 8 }}>
        {legend ?? 'Product details shown to shoppers after a genuine scan'}
      </legend>
      {showProduct ? (
        <div className="inline">
          <div className="field">
            <label htmlFor={`${idPrefix}-name`}>Product name (required)</label>
            <input {...bind('name')} maxLength={200} />
            {err('name')}
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-brand`}>Brand (required)</label>
            <input {...bind('brand')} maxLength={200} />
            {err('brand')}
          </div>
        </div>
      ) : null}
      {showBatch || showProduct ? (
        <div className="inline">
          {showBatch ? (
            <div className="field">
              <label htmlFor={`${idPrefix}-batch_no`}>Batch number (required)</label>
              <input {...bind('batch_no')} className="mono" maxLength={100} />
              {err('batch_no')}
            </div>
          ) : null}
          {showProduct ? (
            <>
              <div className="field">
                <label htmlFor={`${idPrefix}-volume`}>Volume or weight</label>
                <input {...bind('volume')} maxLength={50} placeholder="e.g. 30 ml" />
              </div>
              <div className="field">
                <label htmlFor={`${idPrefix}-mrp`}>MRP</label>
                <input {...bind('mrp')} maxLength={50} placeholder="e.g. ₹499" />
              </div>
            </>
          ) : null}
        </div>
      ) : null}
      {showBatch ? (
        <div className="inline">
          <div className="field">
            <label htmlFor={`${idPrefix}-mfg_date`}>Manufactured (required)</label>
            <input {...bind('mfg_date')} type="date" />
            {err('mfg_date')}
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-expiry_date`}>Expiry (required)</label>
            <input {...bind('expiry_date')} type="date" />
            {err('expiry_date')}
          </div>
        </div>
      ) : null}
      {showProduct ? (
        <>
          <div className="inline">
            <div className="field">
              <label htmlFor={`${idPrefix}-origin`}>Country of origin (required)</label>
              <input {...bind('origin')} maxLength={200} />
              {err('origin')}
            </div>
            <div className="field">
              <label htmlFor={`${idPrefix}-fssai_license`}>FSSAI licence number</label>
              <input {...bind('fssai_license')} className="mono" inputMode="numeric" maxLength={14} placeholder="14 digits, food products only" />
              {err('fssai_license')}
            </div>
          </div>
          <div className="field">
            <label htmlFor={`${idPrefix}-description`}>Description (required)</label>
            <textarea {...bind('description')} maxLength={2000} />
            {err('description')}
          </div>
        </>
      ) : null}
    </fieldset>
  );
}
