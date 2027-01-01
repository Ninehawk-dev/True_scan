import { useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate, formatNumber, temporaryPassword } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import type { Account, BrandSummary } from '../../lib/types';
import { OrgStatusChip, plural, useOpenBrand } from './parts';

export default function Brands() {
  const navigate = useNavigate();
  const openBrand = useOpenBrand();
  const toast = useToast();
  const brands = useLoad((signal) => request<BrandSummary[]>('GET', '/api/godmode/brands', { signal }), []);
  const [params] = useSearchParams();
  const note = (useLocation().state as { note?: string } | null)?.note;
  const [creating, setCreating] = useState(params.get('new') === '1');
  const [search, setSearch] = useState('');
  const [form, setForm] = useState(() => ({ name: '', admin_username: '', admin_name: '', admin_password: params.get('new') === '1' ? temporaryPassword() : '' }));
  const [created, setCreated] = useState<{ brand: string; username: string; password: string } | null>(null);
  const action = useAction();

  async function create(event: FormEvent) {
    event.preventDefault();
    const result = await action.run(() =>
      request<{ brand: { id: number; name: string }; admin: Account }>('POST', '/api/godmode/brands', {
        body: { ...form, admin_name: form.admin_name.trim() || null },
      }),
    );
    if (!result) return;
    setCreated({ brand: result.brand.name, username: result.admin.username, password: form.admin_password });
    setForm({ name: '', admin_username: '', admin_name: '', admin_password: '' });
    setCreating(false);
    brands.reload();
    toast(`Created ${result.brand.name}`);
  }

  const term = search.trim().toLowerCase();
  const shown = (brands.data ?? []).filter((b) => !term || b.name.toLowerCase().includes(term));

  return (
    <>
      <PageHead
        title="All brands"
        description="Every brand on TrueScan. Click a brand for its record: team, printing vendors, print jobs and activity. “Open dashboard” shows it exactly as its team sees it."
        actions={
          <button
            type="button"
            className={creating ? 'btn' : 'btn primary'}
            onClick={() => {
              setCreating((c) => !c);
              setForm((f) => ({ ...f, admin_password: f.admin_password || temporaryPassword() }));
            }}
          >
            {creating ? 'Close' : 'Create brand'}
          </button>
        }
      />
      <div className="stack">
        {note ? (
          <p className="notice" role="status">
            {note}
          </p>
        ) : null}
        {created ? (
          <SecretCard
            title={`Sign-in details for ${created.brand}'s brand admin`}
            username={created.username}
            password={created.password}
            onDone={() => setCreated(null)}
          />
        ) : null}
        {creating ? (
          <form className="panel grid" style={{ gap: 12 }} onSubmit={create}>
            <h3>New brand</h3>
            <div className="inline">
              <div className="field">
                <label htmlFor="brand-name">Brand name</label>
                <input id="brand-name" autoFocus value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </div>
              <div className="field">
                <label htmlFor="brand-admin-name">Brand admin's name</label>
                <input id="brand-admin-name" value={form.admin_name} maxLength={120} onChange={(e) => setForm({ ...form, admin_name: e.target.value })} />
              </div>
            </div>
            <div className="inline">
              <div className="field">
                <label htmlFor="brand-admin-user">Brand admin's username or email</label>
                <input
                  id="brand-admin-user"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={form.admin_username}
                  onChange={(e) => setForm({ ...form, admin_username: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="brand-admin-pass">Temporary password</label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    id="brand-admin-pass"
                    className="mono"
                    autoComplete="off"
                    value={form.admin_password}
                    onChange={(e) => setForm({ ...form, admin_password: e.target.value })}
                  />
                  <button type="button" className="btn small" onClick={() => setForm({ ...form, admin_password: temporaryPassword() })}>
                    New
                  </button>
                </div>
                <span className="hint">They must replace it at first sign-in. At least 10 characters.</span>
              </div>
            </div>
            {action.error ? (
              <p className="notice error" role="alert">
                {action.error}
              </p>
            ) : null}
            <div className="actions">
              <button
                type="submit"
                className="btn primary"
                disabled={action.busy || !form.name.trim() || form.admin_username.trim().length < 3 || form.admin_password.length < 10}
              >
                {action.busy ? 'Creating…' : 'Create brand and admin'}
              </button>
            </div>
          </form>
        ) : null}
        <div className="panel scroll">
          {brands.error ? <ErrorNote message={brands.error} onRetry={brands.reload} /> : null}
          {brands.loading && !brands.data ? <Loading /> : null}
          {brands.data && brands.data.length === 0 ? (
            <Empty>
              No brands yet. Use <b>Create brand</b> above to add the first one and its admin.
            </Empty>
          ) : null}
          {brands.data && brands.data.length > 3 ? (
            <div className="filters">
              <input type="search" aria-label="Search brands" placeholder="Search brands" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          ) : null}
          {brands.data && brands.data.length > 0 && shown.length === 0 ? <Empty>No brand matches “{search}”.</Empty> : null}
          {shown.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Brand</th>
                  <th>Labels</th>
                  <th>Scans (30 days)</th>
                  <th>Team</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.map((b) => (
                  <tr key={b.id} className="link" onClick={() => navigate(`/godmode/brands/${b.id}`)}>
                    <td className="wrap">
                      <Link to={`/godmode/brands/${b.id}`} onClick={(e) => e.stopPropagation()}>
                        <b>{b.name}</b>
                      </Link>{' '}
                      {b.sample ? <Chip tone="neutral">sample data</Chip> : null}
                      {b.status === 'suspended' ? <OrgStatusChip status="suspended" /> : null}
                      {b.admins === 0 ? <Chip tone="warn">no active admin</Chip> : null}
                    </td>
                    <td className="num">{formatNumber(b.labels)}</td>
                    <td className="num">{formatNumber(b.scans_30d)}</td>
                    <td className="small">
                      {[plural(b.admins, 'admin'), plural(b.members, 'member'), plural(b.vendors, 'printing vendor')].join(' · ')}
                    </td>
                    <td>{formatDate(b.created_at)}</td>
                    <td>
                      <button
                        type="button"
                        className="btn small"
                        onClick={(e) => {
                          e.stopPropagation();
                          void openBrand(b);
                        }}
                      >
                        Open dashboard
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      </div>
    </>
  );
}
