import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import RowMenu from '../../components/RowMenu';
import { Chip, Empty, ErrorNote, Loading, PageHead } from '../../components/ui';
import { request } from '../../lib/api';
import { PERMISSION_SHORT, ROLE_LABELS } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PlatformAccount } from '../../lib/types';
import { useAccountTools } from './accountTools';
import { OrgStatusChip } from './parts';

// Columns: Godmode, Brand admin, Brand member, Vendor admin, Vendor operator.
const MATRIX: [string, string, string, string, string, string][] = [
  ['Generator & lab tools', '✓', '–', '–', '–', '–'],
  ['Create labels and print jobs', '✓', '✓', 'If granted', '–', '–'],
  ['Add and choose printing vendors', '✓', '✓', '–', '–', '–'],
  ['Scans, GPS locations and alerts', '✓', '✓', 'If granted', '–', '–'],
  ['Warranties (personal data)', '✓', '✓', 'If granted', '–', '–'],
  ['Offers & ads', '✓', '✓', 'If granted', '–', '–'],
  ['Add people and change access', '✓', '✓', '–', 'Own team', '–'],
  ['Download print files', '✓', '✓', 'If granted', 'Offered jobs', '–'],
  ['Accept jobs on a press', '–', '–', '–', 'Offered jobs', '–'],
  ['Move the code, change the sheet of a job', '✓', '✓', 'If granted', 'Offered jobs', '–'],
  ['Declare labels printed OK', '✓', '✓', '–', 'Offered jobs', '–'],
  ['Close a job', '–', '–', '–', 'Offered jobs', '–'],
  ['Report rejected or voided labels', '✓', '✓', '–', 'Offered jobs', 'Offered jobs'],
  ['Register presses', '–', '–', '–', '✓', '–'],
  ['Approve vendors and presses', '✓', '–', '–', '–', '–'],
];

function access(a: PlatformAccount): string {
  if (a.role === 'brand_admin') return 'Everything in the brand';
  if (a.role === 'vendor_admin') return 'Its offered jobs, presses and team';
  if (a.role === 'vendor_operator') return 'Offered jobs: report rejected or voided';
  return a.permissions.length ? a.permissions.map((p) => PERMISSION_SHORT[p]).join(' · ') : 'Nothing yet';
}

/** Nobody gets in while their own account, or their brand or vendor, is suspended. */
const shutOut = (a: PlatformAccount) => a.status === 'suspended' || a.org_status === 'suspended';
const needsMfa = (a: PlatformAccount) => a.role === 'brand_admin' || a.role === 'vendor_admin';

export default function People() {
  const { account } = useSession();
  const accounts = useLoad((signal) => request<PlatformAccount[]>('GET', '/api/godmode/accounts', { signal }), []);
  const tools = useAccountTools(accounts.reload);
  const [search, setSearch] = useState('');
  const [role, setRole] = useState('');
  const [params] = useSearchParams();
  const [state, setState] = useState(params.get('state') ?? '');

  const term = search.trim().toLowerCase();
  const rows = (accounts.data ?? []).filter((a) => {
    if (role && a.role !== role) return false;
    if (state === 'suspended' && !shutOut(a)) return false;
    if (state === 'active' && shutOut(a)) return false;
    if (state === 'no-mfa' && !(needsMfa(a) && !a.mfa_enrolled)) return false;
    if (state === 'temp' && !a.must_change_password) return false;
    return !term || [a.username, a.name, a.brand, a.vendor].some((v) => v?.toLowerCase().includes(term));
  });
  const filtered = Boolean(term || role || state);

  return (
    <>
      <PageHead
        title="People & access"
        description="Every account on the platform. Reset a password for someone who is locked out, suspend an account without losing anything, or remove it for good."
      />
      {tools.panel}
      <div className="stack">
        <div className="panel scroll">
          <header>
            <h3>Accounts</h3>
            <span className="muted">{accounts.data ? `${accounts.data.length + 1} including Godmode` : ''}</span>
          </header>
          {accounts.error ? <ErrorNote message={accounts.error} onRetry={accounts.reload} /> : null}
          {accounts.loading && !accounts.data ? <Loading /> : null}
          {accounts.data ? (
            <div className="filters">
              <input className="grow" type="search" aria-label="Search people" placeholder="Search by name, username, brand or vendor" value={search} onChange={(e) => setSearch(e.target.value)} />
              <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
                <option value="">All roles</option>
                {(['brand_admin', 'brand_member', 'vendor_admin', 'vendor_operator'] as const).map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <select aria-label="State" value={state} onChange={(e) => setState(e.target.value)}>
                <option value="">Any state</option>
                <option value="active">Active</option>
                <option value="suspended">Suspended</option>
                <option value="no-mfa">Admin without authenticator</option>
                <option value="temp">On a temporary password</option>
              </select>
            </div>
          ) : null}
          {accounts.data ? (
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Organisation</th>
                  <th>Access</th>
                  <th>Authenticator</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {!filtered ? (
                  <tr>
                    <td className="mono">{account?.username}</td>
                    <td>
                      <Chip tone="neutral">Godmode</Chip>
                    </td>
                    <td>All brands</td>
                    <td>Everything</td>
                    <td className="muted">—</td>
                    <td>
                      <OrgStatusChip status="active" />
                    </td>
                    <td />
                  </tr>
                ) : null}
                {rows.map((a) => (
                  <tr key={a.id} className={a.status === 'suspended' ? 'dim' : undefined}>
                    <td>
                      <span className="mono">{a.username}</span>
                      {a.name || a.company ? <div className="small muted">{[a.name, a.company].filter(Boolean).join(' · ')}</div> : null}
                    </td>
                    <td>
                      <Chip tone="neutral">{ROLE_LABELS[a.role]}</Chip>
                    </td>
                    <td>
                      {a.brand_id ? <Link to={`/godmode/brands/${a.brand_id}`}>{a.brand}</Link> : a.vendor_id ? <Link to={`/godmode/vendors/${a.vendor_id}`}>{a.vendor}</Link> : '—'}
                    </td>
                    <td className="small" style={{ whiteSpace: 'normal', maxWidth: 190 }}>
                      {access(a)}
                    </td>
                    <td>
                      {needsMfa(a) ? a.mfa_enrolled ? <Chip tone="ok">On</Chip> : <Chip tone="warn">Not set up</Chip> : <span className="muted">Not needed</span>}
                    </td>
                    <td>
                      {a.status !== 'suspended' && a.org_status === 'suspended' ? <Chip tone="bad">{a.brand_id ? 'Brand suspended' : 'Vendor suspended'}</Chip> : <OrgStatusChip status={a.status} />}
                      {a.must_change_password ? <div className="small muted">temporary password</div> : null}
                    </td>
                    <td>
                      <RowMenu label={`Actions for ${a.username}`} items={tools.itemsFor({ ...a, org_name: a.brand ?? a.vendor })} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {accounts.data && accounts.data.length === 0 ? <Empty>No brand or vendor accounts yet.</Empty> : null}
          {accounts.data && accounts.data.length > 0 && rows.length === 0 ? <Empty>Nobody matches those filters.</Empty> : null}
        </div>
        <div className="panel scroll">
          <header>
            <h3>What each role can do</h3>
          </header>
          <table>
            <thead>
              <tr>
                <th />
                <th>Godmode</th>
                <th>Brand admin</th>
                <th>Brand member</th>
                <th>Vendor admin</th>
                <th>Vendor operator</th>
              </tr>
            </thead>
            <tbody>
              {MATRIX.map(([what, ...cells]) => (
                <tr key={what}>
                  <td className="wrap">{what}</td>
                  {cells.map((cell, i) => (
                    <td key={i}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
