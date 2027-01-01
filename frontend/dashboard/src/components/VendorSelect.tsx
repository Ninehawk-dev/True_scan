import { Link } from 'react-router-dom';
import { useBrandApi, useLoad } from '../lib/hooks';
import type { Engagement } from '../lib/types';

const nameOf = (e: Engagement) => e.vendor_name ?? `Vendor ${e.vendor_id}`;

/** The printing vendors this brand works with, to offer a job to. Brand admins only. */
export default function VendorSelect({
  id,
  value,
  onChange,
  disabled,
  current,
}: {
  id: string;
  value: number | null;
  onChange(vendorId: number | null, vendorName: string | null): void;
  disabled?: boolean;
  /** A job already offered to a vendor the brand no longer works with still shows its name. */
  current?: { id: number | null; name: string | null };
}) {
  const api = useBrandApi();
  const engagements = useLoad((signal) => (disabled ? Promise.resolve([]) : api.get<Engagement[]>('/api/brand/vendors', undefined, signal)), [api, disabled]);
  const active = (engagements.data ?? []).filter((e) => e.status === 'active');
  const missing = current?.id != null && !active.some((e) => e.vendor_id === current.id);
  // Until the list is here nobody can say that they stopped working together.
  const ended = missing && engagements.data !== undefined && !disabled;

  function choose(text: string) {
    const chosen = text ? Number(text) : null;
    const found = active.find((e) => e.vendor_id === chosen);
    onChange(chosen, found ? nameOf(found) : chosen === null ? null : (current?.name ?? null));
  }

  return (
    <div className="field">
      <label htmlFor={id}>Printing vendor</label>
      <select id={id} value={value ?? ''} disabled={disabled} onChange={(e) => choose(e.target.value)}>
        <option value="">None: we print them ourselves, or choose later</option>
        {missing ? <option value={current?.id ?? ''}>{current?.name ?? 'Current vendor'}{ended ? ' (you no longer work together)' : ''}</option> : null}
        {active.map((e) => (
          <option key={e.vendor_id} value={e.vendor_id}>
            {nameOf(e)}
            {e.presses && e.presses.length === 0 ? ' (no approved press yet)' : ''}
          </option>
        ))}
      </select>
      {engagements.error ? (
        <span className="field-error" role="alert">
          Your vendors didn't load.{' '}
          <button type="button" className="link-btn" onClick={engagements.reload}>
            Try again
          </button>
        </span>
      ) : null}
      {!disabled && engagements.data && active.length === 0 ? (
        <span className="hint">
          To offer jobs to a print shop, add it under <Link to="/brand/vendors">Printing vendors</Link> first.
        </span>
      ) : null}
    </div>
  );
}
