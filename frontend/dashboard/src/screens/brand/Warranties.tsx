import { Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { saveBlob } from '../../lib/api';
import { formatDate, formatDateTime, toCsv, todayIso } from '../../lib/format';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { Warranty } from '../../lib/types';

export default function Warranties() {
  const api = useBrandApi();
  const warranties = useLoad((signal) => api.get<Warranty[]>('/api/brand/warranties', undefined, signal), [api]);
  const rows = warranties.data ?? [];

  function exportCsv() {
    const csv = toCsv(
      rows.map((w) => ({ ...w, purchase_date: w.purchase_date ?? '', created_at: formatDateTime(w.created_at) })),
      [
        { key: 'name', label: 'Name' },
        { key: 'email', label: 'Email' },
        { key: 'serial', label: 'Label' },
        { key: 'product', label: 'Product' },
        { key: 'purchase_date', label: 'Purchased' },
        { key: 'created_at', label: 'Registered' },
      ],
    );
    saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `warranties-${todayIso()}.csv`);
  }

  return (
    <>
      <PageHead
        title="Warranties"
        description="Shoppers who registered a warranty after a scan that matched your records. This is personal data: only admins and members given access can see it."
        actions={
          <button type="button" className="btn" disabled={rows.length === 0} onClick={exportCsv}>
            Export CSV
          </button>
        }
      />
      <div className="panel scroll">
        {warranties.error ? <ErrorNote message={warranties.error} onRetry={warranties.reload} /> : null}
        {warranties.loading && !warranties.data ? <Loading /> : null}
        {warranties.data && rows.length === 0 ? <Empty>No warranty registrations yet.</Empty> : null}
        {rows.length > 0 ? (
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Label</th>
                <th>Product</th>
                <th>Purchased</th>
                <th>Registered</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((w) => (
                <tr key={w.id}>
                  <td>{w.name ?? '—'}</td>
                  <td>{w.email ? <a href={`mailto:${w.email}`}>{w.email}</a> : '—'}</td>
                  <td className="mono">{w.serial ?? '—'}</td>
                  <td>{w.product}</td>
                  <td>{formatDate(w.purchase_date)}</td>
                  <td>{formatDateTime(w.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
      </div>
    </>
  );
}
