import { Link } from 'react-router-dom';
import { useBrandApi, useLoad } from '../lib/hooks';
import type { Engagement } from '../lib/types';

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
  onChange(vendorId: number | null): void;
  disabled?: boolean;
  /** A job already offered to a vendor the brand no longer works with still shows its name. */
  current?: { id: number | null; name: string | null };
}) {
  const api = useBrandApi();
  const engagements = useLoad((signal) => (disabled ? Promise.resolve([]) : api.get<Engagement[]>('/api/brand/vendors', undefined, signal)), [api, disabled]);
  const active = (engagements.data ?? []).filter((e) => e.status === 'active');
  const missing = current?.id != null && !active.some((e) => e.vendor_id === current.id);

  return (
    <div className="field">
      <label htmlFor={id}>Printing vendor</label>
      <select id={id} value={value ?? ''} disabled={disabled} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
        <option value="">Not assigned</option>
        {missing ? <option value={current?.id ?? ''}>{current?.name ?? 'Current vendor'} (no longer engaged)</option> : null}
        {active.map((e) => (
          <option key={e.vendor_id} value={e.vendor_id}>
            {e.vendor_name ?? `Vendor ${e.vendor_id}`}
            {e.presses && e.presses.length === 0 ? ' (no approved press yet)' : ''}
          </option>
        ))}
      </select>
      {!disabled && engagements.data && active.length === 0 ? (
        <span className="hint">
          Engage a vendor in <Link to="/brand/vendors">Printing vendors</Link> first, then you can offer jobs to them.
        </span>
      ) : null}
    </div>
  );
}
