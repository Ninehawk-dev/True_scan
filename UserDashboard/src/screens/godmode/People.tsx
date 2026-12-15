import { useState } from 'react';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText, request } from '../../lib/api';
import { formatDate, PERMISSION_SHORT, ROLE_LABELS } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { PlatformAccount } from '../../lib/types';

const MATRIX: [string, string, string, string, string][] = [
  ['Generator & lab tools', '✓', '–', '–', '–'],
  ['Create labels and bulk print jobs', '✓', '✓', 'If granted', '–'],
  ['Place codes in artwork, download print files', '✓', '✓', 'If granted', 'Assigned jobs'],
  ['Scans, GPS locations and alerts', '✓', '✓', 'If granted', '–'],
  ['Warranties (personal data)', '✓', '✓', 'If granted', '–'],
  ['Offers & ads', '✓', '✓', 'If granted', '–'],
  ['Add people and change access', '✓', '✓', '–', '–'],
];

export default function People() {
  const { account } = useSession();
  const toast = useToast();
  const accounts = useLoad((signal) => request<PlatformAccount[]>('GET', '/api/godmode/accounts', { signal }), []);
  const [removing, setRemoving] = useState<number | null>(null);

  async function remove(target: PlatformAccount) {
    if (!window.confirm(`Remove ${target.username}? They'll be signed out everywhere and can't sign in again.`)) return;
    setRemoving(target.id);
    try {
      await request('DELETE', `/api/godmode/accounts/${target.id}`);
      accounts.setData((list) => (list ?? []).filter((a) => a.id !== target.id));
      toast(`Removed ${target.username}`);
    } catch (err) {
      toast(errorText(err));
    } finally {
      setRemoving(null);
    }
  }

  return (
    <>
      <PageHead title="People & access" description="Every account on the platform and what its role can do. Brand admins manage their own teams." />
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
                  <th>Brand</th>
                  <th>Access</th>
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
                  <td className="muted">Set on Render</td>
                  <td />
                </tr>
                {accounts.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <span className="mono">{a.username}</span>
                      {a.name || a.company ? <div className="small muted">{[a.name, a.company].filter(Boolean).join(' · ')}</div> : null}
                    </td>
                    <td>
                      <Chip tone={a.role === 'partner' ? 'warn' : 'neutral'}>{ROLE_LABELS[a.role]}</Chip>
                    </td>
                    <td>{a.brand ?? '—'}</td>
                    <td className="small">
                      {a.role === 'brand_admin'
                        ? 'Everything in the brand'
                        : a.role === 'partner'
                          ? 'Assigned print jobs'
                          : a.permissions.length
                            ? a.permissions.map((p) => PERMISSION_SHORT[p]).join(' · ')
                            : 'Nothing yet'}
                    </td>
                    <td>{formatDate(a.created_at)}</td>
                    <td>
                      <button type="button" className="btn small danger" disabled={removing !== null} onClick={() => void remove(a)}>
                        {removing === a.id ? 'Removing…' : 'Remove'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
          {accounts.data && accounts.data.length === 0 ? <Empty>No brand or partner accounts yet.</Empty> : null}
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
                <th>Printing partner</th>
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
