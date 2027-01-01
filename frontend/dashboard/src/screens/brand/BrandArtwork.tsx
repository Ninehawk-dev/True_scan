import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import ConfirmDialog from '../../components/ConfirmDialog';
import RenameDialog from '../../components/RenameDialog';
import SheetPanel from '../../components/SheetPanel';
import { DetailHeader, ErrorNote, Loading, useToast } from '../../components/ui';
import { plural } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import type { ArtworkConfig, Sheet } from '../../lib/types';

export default function BrandArtwork() {
  const { id } = useParams();
  const configId = Number(id);
  const api = useBrandApi();
  const navigate = useNavigate();
  const toast = useToast();
  const [asking, setAsking] = useState<'rename' | 'delete' | null>(null);
  const change = useAction();
  const config = useLoad(
    async (signal) => {
      const list = await api.get<ArtworkConfig[]>('/api/brand/artwork', undefined, signal);
      const found = list.find((c) => c.id === configId);
      if (!found) throw new Error("This artwork doesn't exist, or it belongs to another brand.");
      return found;
    },
    [api, configId],
  );

  const adapter = useMemo<ArtworkAdapter>(
    () => ({
      loadPdf: () => api.bytes(`/api/brand/artwork/${configId}/file`),
      save: (placement) => api.patch<ArtworkConfig>(`/api/brand/artwork/${configId}`, { placement }),
      replace: (file) => {
        const form = new FormData();
        form.append('file', file);
        return api.putForm<ArtworkConfig>(`/api/brand/artwork/${configId}/file`, form);
      },
      proof: () => api.download(`/api/brand/artwork/${configId}/proof`, undefined, `proof-${configId}.pdf`),
    }),
    [api, configId],
  );

  function ask(what: 'rename' | 'delete') {
    change.setError(null);
    setAsking(what);
  }

  async function rename(name: string) {
    const updated = await change.run(() => api.patch<ArtworkConfig>(`/api/brand/artwork/${configId}`, { name }));
    if (!updated) return;
    config.setData(() => updated);
    setAsking(null);
    toast(`Renamed to ${updated.name}`);
  }

  async function remove() {
    const done = await change.run(async () => {
      await api.del(`/api/brand/artwork/${configId}`);
      return true;
    });
    if (!done) return;
    toast('Artwork deleted');
    navigate('/brand/bulk');
  }

  const c = config.data;
  return (
    <>
      <DetailHeader
        back="Print jobs & artwork"
        backTo="/brand/bulk"
        title={c ? c.name : 'Artwork'}
        meta={c ? `${plural(c.pages.length, 'page')} · the code is added on top; nothing else in your PDF changes` : undefined}
        actions={
          c ? (
            <>
              <button type="button" className="btn" onClick={() => ask('rename')}>
                Rename
              </button>
              <button type="button" className="btn danger" onClick={() => ask('delete')}>
                Delete
              </button>
              <Link className="btn primary" to={`/brand/bulk/new?newJob=${c.id}`}>
                New print job with this artwork
              </Link>
            </>
          ) : undefined
        }
      />
      {config.error ? <ErrorNote message={config.error} onRetry={config.reload} /> : null}
      {!c && config.loading ? <Loading /> : null}
      {c ? (
        <>
          <p className="notice" style={{ marginBottom: 14 }}>
            New print jobs start from this artwork. Jobs that already exist keep their own copy
            {c.open_jobs && c.open_jobs.length > 0 ? (
              <>
                ; to change one of those, open the job:{' '}
                {c.open_jobs.slice(0, 5).map((j, i) => (
                  <span key={j.id}>
                    {i > 0 ? ', ' : ''}
                    <Link to={`/brand/bulk/jobs/${j.id}`}>{j.name}</Link>
                  </span>
                ))}
                {c.open_jobs.length > 5 ? ` and ${c.open_jobs.length - 5} more` : ''}
              </>
            ) : null}
            .
          </p>
          <ArtworkEditor config={c} adapter={adapter} onChange={(updated) => config.setData((held) => ({ ...updated, open_jobs: updated.open_jobs ?? held?.open_jobs }))} />
          <SheetPanel
            config={c}
            onSave={async (sheet: Sheet) => {
              const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${configId}`, { sheet });
              config.setData((held) => ({ ...updated, open_jobs: updated.open_jobs ?? held?.open_jobs }));
            }}
          />
        </>
      ) : null}
      {c && asking === 'rename' ? <RenameDialog what="artwork" current={c.name} busy={change.busy} error={change.error} onSave={(name) => void rename(name)} onCancel={() => setAsking(null)} /> : null}
      {c && asking === 'delete' ? (
        <ConfirmDialog
          title={`Delete ${c.name}?`}
          confirmLabel="Delete artwork"
          busyLabel="Deleting…"
          danger
          busy={change.busy}
          error={change.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => void remove()}
        >
          <p>The PDF and the position of its code are removed for good. Artwork that a print job uses can't be deleted.</p>
        </ConfirmDialog>
      ) : null}
    </>
  );
}
