import { useSearchParams } from 'react-router-dom';
import { ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { STATUS_LABELS } from '../../components/JobAccounting';
import { useLoad } from '../../lib/hooks';
import type { BrandSummary, GodmodeJob, JobStatus, Vendor } from '../../lib/types';
import { JobsTable } from './parts';

/** Every print job on the platform, across brands. */
export default function PrintJobs() {
  // The filters live in the address, so Back and a link from the home page keep them.
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const brandId = params.get('brand') ?? '';
  const vendorId = params.get('vendor') ?? '';
  const attention = params.get('attention') === '1';
  const filter = (key: string, value: string) =>
    setParams(
      (old) => {
        const next = new URLSearchParams(old);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const brands = useLoad((signal) => request<BrandSummary[]>('GET', '/api/godmode/brands', { signal }), []);
  const vendors = useLoad((signal) => request<Vendor[]>('GET', '/api/godmode/vendors', { signal }), []);
  const jobs = useLoad(
    (signal) =>
      request<GodmodeJob[]>('GET', '/api/godmode/print-jobs', {
        signal,
        query: { status, brand_id: brandId, vendor_id: vendorId, attention: attention || undefined },
      }),
    [status, brandId, vendorId, attention],
  );
  const filtered = Boolean(status || brandId || vendorId || attention);

  return (
    <>
      <PageHead
        title="Print jobs"
        description="Every print job across all brands: who it is for, which vendor has it, and how many labels are printed. Use “Needs attention” to see jobs that are past their due date or closed with unaccounted labels."
      />
      <section className="panel">
        <div className="filters">
          <select aria-label="Status" value={status} onChange={(e) => filter('status', e.target.value)}>
            <option value="">Any status</option>
            {(Object.keys(STATUS_LABELS) as JobStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <select aria-label="Brand" value={brandId} onChange={(e) => filter('brand', e.target.value)}>
            <option value="">All brands</option>
            {(brands.data ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
          <select aria-label="Vendor" value={vendorId} onChange={(e) => filter('vendor', e.target.value)}>
            <option value="">All vendors</option>
            {(vendors.data ?? []).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={attention} onChange={(e) => filter('attention', e.target.checked ? '1' : '')} /> Needs attention
          </label>
        </div>
        {jobs.error ? <ErrorNote message={jobs.error} onRetry={jobs.reload} /> : null}
        {jobs.loading && !jobs.data ? <Loading /> : null}
        {jobs.data ? <JobsTable jobs={jobs.data} empty={filtered ? 'No print jobs match those filters.' : 'No print jobs yet. They appear here once a brand creates one.'} /> : null}
      </section>
    </>
  );
}
