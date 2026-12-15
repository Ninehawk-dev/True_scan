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

export function productProblem(p: ProductDetails): string | null {
  if (![p.name, p.brand, p.batch_no, p.mfg_date, p.expiry_date, p.origin, p.description].every((v) => v && v.trim())) {
    return 'Fill in every product detail marked required.';
  }
  if (p.expiry_date < p.mfg_date) return 'The expiry date must not be before the manufacturing date.';
  const fssai = blank(p.fssai_license);
  if (fssai && !/^\d{14}$/.test(fssai)) return 'FSSAI licence numbers are 14 digits.';
  return null;
}

interface Props {
  value: ProductDetails;
  onChange(value: ProductDetails): void;
  idPrefix: string;
}

export default function ProductFields({ value, onChange, idPrefix }: Props) {
  const bind = (key: keyof ProductDetails) => ({
    id: `${idPrefix}-${key}`,
    value: value[key] ?? '',
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange({ ...value, [key]: e.target.value }),
  });
  return (
    <fieldset className="grid" style={{ border: 0, padding: 0, margin: 0, gap: 10 }}>
      <legend className="small" style={{ fontWeight: 600, color: 'var(--ink-2)', marginBottom: 8 }}>
        Product details shown to shoppers after a genuine scan
      </legend>
      <div className="inline">
        <div className="field">
          <label htmlFor={`${idPrefix}-name`}>Product name (required)</label>
          <input {...bind('name')} maxLength={200} />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-brand`}>Brand (required)</label>
          <input {...bind('brand')} maxLength={200} />
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor={`${idPrefix}-batch_no`}>Batch number (required)</label>
          <input {...bind('batch_no')} className="mono" maxLength={100} />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-volume`}>Volume or weight</label>
          <input {...bind('volume')} maxLength={50} placeholder="e.g. 30 ml" />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-mrp`}>MRP</label>
          <input {...bind('mrp')} maxLength={50} placeholder="e.g. ₹499" />
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor={`${idPrefix}-mfg_date`}>Manufactured (required)</label>
          <input {...bind('mfg_date')} type="date" />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-expiry_date`}>Expiry (required)</label>
          <input {...bind('expiry_date')} type="date" />
        </div>
        <div className="field">
          <label htmlFor={`${idPrefix}-origin`}>Country of origin (required)</label>
          <input {...bind('origin')} maxLength={200} />
        </div>
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-fssai_license`}>FSSAI licence number</label>
        <input {...bind('fssai_license')} className="mono" inputMode="numeric" maxLength={14} placeholder="14 digits, food products only" />
      </div>
      <div className="field">
        <label htmlFor={`${idPrefix}-description`}>Description (required)</label>
        <textarea {...bind('description')} maxLength={2000} />
      </div>
    </fieldset>
  );
}
