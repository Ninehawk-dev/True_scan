import { useState, type FormEvent } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import NewVendorForm from '../../components/NewVendorForm';
import SecretCard from '../../components/SecretCard';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { formatDate } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import type { Engagement, NewVendor } from '../../lib/types';
import { TECHNOLOGY_LABELS } from '../vendor/Presses';

interface DirectoryEntry {
  id: number;
  name: string;
}

function PressList({ e }: { e: Engagement }) {
  const presses = e.presses ?? [];
  if (presses.length === 0) {
    return (
      <span className="small muted">{e.status === 'active' ? 'None approved yet. They can’t accept a job until TrueScan approves one.' : '—'}</span>
    );
  }
  return (
    <span className="small">
      {presses.map((p, i) => (
        <span key={`${p.name}-${i}`}>
          {i > 0 ? ' · ' : ''}
          {p.name} <span className="muted">({TECHNOLOGY_LABELS[p.technology] ?? p.technology})</span>
        </span>
      ))}
    </span>
  );
}

export default function Vendors() {
  const api = useBrandApi();
  const toast = useToast();
  const engagements = useLoad((signal) => api.get<Engagement[]>('/api/brand/vendors', undefined, signal), [api]);
  const directory = useLoad((signal) => api.get<DirectoryEntry[]>('/api/brand/vendors/directory', undefined, signal), [api]);
  const [choice, setChoice] = useState('');
  const [ending, setEnding] = useState<Engagement | null>(null);
  const [secret, setSecret] = useState<{ title: string; username: string; password: string } | null>(null);
  const engage = useAction();
  const revoke = useAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!choice) return;
    const created = await engage.run(() => api.post<Engagement>('/api/brand/vendors', { vendor_id: Number(choice) }));
    if (!created) return;
    toast(`You now work with ${created.vendor_name ?? 'this vendor'}`);
    setChoice('');
    engagements.reload();
    directory.reload();
  }

  async function confirmRevoke() {
    if (!ending) return;
    const done = await revoke.run(async () => {
      await api.del(`/api/brand/vendors/${ending.vendor_id}`);
      return true;
    });
    if (!done) return;
    toast(`Stopped working with ${ending.vendor_name}`);
    setEnding(null);
    engagements.reload();
    directory.reload();
  }

  const rows = engagements.data ?? [];
  return (
    <>
      <PageHead
        title="Printing vendors"
        description="Add the printing companies you work with. A vendor only ever sees the jobs you offer to them, never your scans, warranties or other brands."
      />
      {secret ? (
        <div style={{ marginBottom: 16 }}>
          <SecretCard {...secret} ifLost="ask TrueScan to reset it" onDone={() => setSecret(null)} />
        </div>
      ) : null}
      <div className="grid split">
        <section className="panel scroll" aria-labelledby="vendors-title">
          <header>
            <h3 id="vendors-title">Vendors you work with</h3>
          </header>
          {engagements.error ? <ErrorNote message={engagements.error} onRetry={engagements.reload} /> : null}
          {engagements.loading && !engagements.data ? <Loading /> : null}
          {engagements.data && rows.length === 0 ? <Empty>You don't work with a printing vendor yet. Add the company that prints your labels.</Empty> : null}
          {rows.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Approved presses</th>
                  <th>Jobs</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id} className={e.status === 'active' ? undefined : 'dim'}>
                    <td className="wrap narrow">
                      <b>{e.vendor_name ?? `Vendor ${e.vendor_id}`}</b>{' '}
                      {e.status === 'active' ? <Chip tone="ok">Active</Chip> : <Chip tone="neutral">Ended</Chip>}
                      <div className="small muted">Since {formatDate(e.created_at)}</div>
                    </td>
                    <td className="wrap">
                      <PressList e={e} />
                    </td>
                    <td className="num">
                      {e.jobs}
                      {e.jobs_open ? <div className="small muted">{e.jobs_open} open</div> : null}
                    </td>
                    <td>
                      {e.status === 'active' ? (
                        <button type="button" className="btn small danger" style={{ whiteSpace: 'normal', textAlign: 'left', width: 118 }} onClick={() => setEnding(e)}>
                          Stop working together
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        <div className="stack">
          {directory.loading && !directory.data ? <Loading /> : null}
          {/* With nothing to choose from there is only the form for a new one. */}
          {(directory.data ?? []).length > 0 ? (
            <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="engage-title">
              <h3 id="engage-title">Choose one already on TrueScan</h3>
              <div className="field">
                <label htmlFor="engage-vendor">Vendor</label>
                <select id="engage-vendor" value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Choose a vendor…</option>
                  {(directory.data ?? []).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </div>
              {engage.error ? (
                <p className="notice error" role="alert">
                  {engage.error}
                </p>
              ) : null}
              <button type="submit" className="btn primary" disabled={engage.busy || !choice}>
                {engage.busy ? 'Adding…' : 'Work with this vendor'}
              </button>
            </form>
          ) : null}
          {directory.error ? <ErrorNote message={directory.error} onRetry={directory.reload} /> : null}
          <NewVendorForm
            hidden={Boolean(secret) || (directory.loading && !directory.data)}
            title="Add a new printing vendor"
            submitLabel="Add this vendor"
            usernameHint="The person at the printing company who signs in first. They can add their own team."
            note="They sign in and add their press. Once TrueScan approves the press, they can accept your jobs."
            create={(body) => api.post<NewVendor>('/api/brand/vendors/new', body)}
            onCreated={(created, password) => {
              setSecret({ title: `Sign-in details for ${created.vendor.name}`, username: created.admin.username, password });
              toast(`You now work with ${created.vendor.name}`);
              engagements.reload();
              directory.reload();
            }}
          />
        </div>
      </div>

      {ending ? (
        <ConfirmDialog
          danger
          title={`Stop working with ${ending.vendor_name ?? 'this vendor'}?`}
          confirmLabel="Stop working together"
          busy={revoke.busy}
          error={revoke.error}
          onCancel={() => {
            setEnding(null);
            revoke.setError(null);
          }}
          onConfirm={() => void confirmRevoke()}
        >
          <p>
            They keep access to jobs they already hold, so they can declare and close them, but they can't download print files or get new jobs from you.
            {ending.jobs_open ? ` ${ending.jobs_open} job${ending.jobs_open === 1 ? ' is' : 's are'} still open with them.` : ''}
          </p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
