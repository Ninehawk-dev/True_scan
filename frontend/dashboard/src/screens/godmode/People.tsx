import { useState } from 'react';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, PERMISSION_SHORT, ROLE_LABELS } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PlatformAccount } from '../../lib/types';

// Columns: Godmode, Brand admin, Brand member, Vendor admin, Vendor operator.
const MATRIX: [string, string, string, string, string, string][] = [
  ['Generator & lab tools', '✓', '–', '–', '–', '–'],
  ['Create labels and bulk print jobs', '✓', '✓', 'If granted', '–', '–'],
  ['Engage printing vendors', '✓', '✓', '–', '–', '–'],
  ['Scans, GPS locations and alerts', '✓', '✓', 'If granted', '–', '–'],
  ['Warranties (personal data)', '✓', '✓', 'If granted', '–', '–'],
  ['Offers & ads', '✓', '✓', 'If granted', '–', '–'],
  ['Add people and change access', '✓', '✓', '–', 'Own team', '–'],
  ['Accept jobs, adjust placement, download print files', '–', '–', '–', 'Offered jobs', '–'],
  ['Declare printed OK, close a job', '–', '–', '–', 'Offered jobs', '–'],
  ['Report rejected or voided labels', '–', '–', '–', 'Offered jobs', 'Offered jobs'],
  ['Register presses', '–', '–', '–', '✓', '–'],
  ['Approve vendors and presses', '✓', '–', '–', '–', '–'],
];

function access(a: PlatformAccount): string {
  if (a.role === 'brand_admin') return 'Everything in the brand';
  if (a.role === 'vendor_admin') return 'Its offered jobs, presses and team';
  if (a.role === 'vendor_operator') return 'Offered jobs: report rejected or voided';
  return a.permissions.length ? a.permissions.map((p) => PERMISSION_SHORT[p]).join(' · ') : 'Nothing yet';
}

export default function People() {
  const { account } = useSession();
  const toast = useToast();
  const accounts = useLoad((signal) => request<PlatformAccount[]>('GET', '/api/godmode/accounts', { signal }), []);
  const [busy, setBusy] = useState<number | null>(null);

  async function remove(target: PlatformAccount) {
    if (!window.confirm(`Remove ${target.username}? They'll be signed out everywhere and can't sign in again.`)) return;
    setBusy(target.id);
    try {
      await request('DELETE', `/api/godmode/accounts/${target.id}`);
      accounts.setData((list) => (list ?? []).filter((a) => a.id !== target.id));
      toast(`Removed ${target.username}`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  async function resetMfa(target: PlatformAccount) {
    if (!window.confirm(`Remove ${target.username}'s authenticator? They'll be signed out and set up a new one at their next sign-in. Only do this once you're sure it's really them asking.`)) return;
    setBusy(target.id);
    try {
      await request('POST', `/api/godmode/accounts/${target.id}/reset-mfa`);
      accounts.setData((list) => (list ?? []).map((a) => (a.id === target.id ? { ...a, mfa_enrolled: false } : a)));
      toast(`Authenticator reset for ${target.username}`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  const needsMfa = (a: PlatformAccount) => a.role === 'brand_admin' || a.role === 'vendor_admin';

  return (
    <>
      <PageHead title="People & access" description="Every account on the platform and what its role can do. Brand and vendor admins manage their own teams." />
      <div className="grid split">
        <div className="panel scroll">
          <header>
            <h3>Accounts</h3>
            <span className="muted">{accounts.data ? `${accounts.data.length + 1} including Godmode` : ''}</span>
          </header>
          {accounts.error ? <ErrorNote message={accounts.error} onRetry={accounts.reload} /> : null}
          {accounts.loading && !accounts.data ? <Loading /> : null}
          {accounts.data ? (
            <table>
              <thead>
                <tr>
                  <th>Account</th>
                  <th>Role</th>
                  <th>Organisation</th>
                  <th>Access</th>
                  <th>Authenticator</th>
                  <th>Added</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="mono">{account?.username}</td>
                  <td>
                    <Chip tone="neutral">Godmode</Chip>
                  </td>
                  <td>All brands</td>
                  <td>Everything</td>
                  <td className="muted">—</td>
                  <td className="muted">Set on the server</td>
                  <td />
                </tr>
                {accounts.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="mono">{a.username}</span>
                      {a.name || a.company ? <div className="small muted">{[a.name, a.company].filter(Boolean).join(' · ')}</div> : null}
                    </td>
                    <td>
                      <Chip tone="neutral">{ROLE_LABELS[a.role]}</Chip>
                    </td>
                    <td>{a.brand ?? a.vendor ?? '—'}</td>
                    <td className="small">{access(a)}</td>
                    <td>
                      {needsMfa(a) ? a.mfa_enrolled ? <Chip tone="ok">On</Chip> : <Chip tone="warn">Not set up</Chip> : <span className="muted">Not needed</span>}
                    </td>
                    <td>{formatDate(a.created_at)}</td>
                    <td>
                      <div className="actions">
                        {needsMfa(a) && a.mfa_enrolled ? (
                          <button type="button" className="btn small" disabled={busy !== null} onClick={() => void resetMfa(a)}>
                            Reset authenticator
                          </button>
                        ) : null}
                        <button type="button" className="btn small danger" disabled={busy !== null} onClick={() => void remove(a)}>
                          {busy === a.id ? 'Working…' : 'Remove'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {accounts.data && accounts.data.length === 0 ? <Empty>No brand or vendor accounts yet.</Empty> : null}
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
