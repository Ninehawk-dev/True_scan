import { useState, type FormEvent } from 'react';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import type { Engagement } from '../../lib/types';

interface DirectoryEntry {
  id: number;
  name: string;
}

export default function Vendors() {
  const api = useBrandApi();
  const toast = useToast();
  const engagements = useLoad((signal) => api.get<Engagement[]>('/api/brand/vendors', undefined, signal), [api]);
  const directory = useLoad((signal) => api.get<DirectoryEntry[]>('/api/brand/vendors/directory', undefined, signal), [api]);
  const [choice, setChoice] = useState('');
  const engage = useAction();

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

  async function revoke(e: Engagement) {
    if (!window.confirm(`Stop working with ${e.vendor_name}? They keep access to jobs they already hold, so they can declare and close them, but they can't download print files or get new jobs.`)) return;
    try {
      await api.del(`/api/brand/vendors/${e.vendor_id}`);
      toast(`Stopped working with ${e.vendor_name}`);
      engagements.reload();
      directory.reload();
    } catch (err) {
      toast(errorText(err));
    }
  }

  const rows = engagements.data ?? [];
  return (
    <>
      <PageHead
        title="Printing vendors"
        description="Choose which printing companies you work with. A vendor only ever sees the jobs you offer to them, never your scans, warranties or other brands."
      />
      <div className="grid split">
        <section className="panel scroll" aria-labelledby="vendors-title">
          <header>
            <h3 id="vendors-title">Vendors you work with</h3>
          </header>
          {engagements.error ? <ErrorNote message={engagements.error} onRetry={engagements.reload} /> : null}
          {engagements.loading && !engagements.data ? <Loading /> : null}
          {engagements.data && rows.length === 0 ? <Empty>You haven't engaged a printing vendor yet.</Empty> : null}
          {rows.length > 0 ? (
            <table>
              <thead>
                <tr>
                  <th>Vendor</th>
                  <th>Status</th>
                  <th>Jobs</th>
                  <th>Since</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <b>{e.vendor_name ?? `Vendor ${e.vendor_id}`}</b>
                    </td>
                    <td>{e.status === 'active' ? <Chip tone="ok">Active</Chip> : <Chip tone="neutral">Ended</Chip>}</td>
                    <td className="num">{e.jobs}</td>
                    <td>{formatDate(e.created_at)}</td>
                    <td>
                      {e.status === 'active' ? (
                        <button type="button" className="btn small danger" onClick={() => void revoke(e)}>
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

        <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="engage-title">
          <h3 id="engage-title">Work with a vendor</h3>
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
            {directory.data && directory.data.length === 0 ? (
              <span className="hint">No other vendors are registered on TrueScan yet. A platform admin adds printing companies.</span>
            ) : null}
          </div>
          {engage.error ? (
            <p className="notice error" role="alert">
              {engage.error}
            </p>
          ) : null}
          <button type="submit" className="btn primary" disabled={engage.busy || !choice}>
            {engage.busy ? 'Adding…' : 'Work with this vendor'}
          </button>
          <p className="small muted">This asks for a fresh authenticator code. Only brand admins can do it.</p>
        </form>
      </div>
    </>
  );
}
