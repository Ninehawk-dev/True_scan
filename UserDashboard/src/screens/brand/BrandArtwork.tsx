import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import SheetPanel from '../../components/SheetPanel';
import { ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { errorText } from '../../lib/api';
import { useBrandApi, useLoad } from '../../lib/hooks';
import type { ArtworkConfig, Sheet } from '../../lib/types';

export default function BrandArtwork() {
  const { id } = useParams();
  const configId = Number(id);
  const api = useBrandApi();
  const navigate = useNavigate();
  const toast = useToast();
  const [renaming, setRenaming] = useState<string | null>(null);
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

  async function rename() {
    if (renaming === null || !renaming.trim()) return;
    try {
      const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${configId}`, { name: renaming.trim() });
      config.setData(() => updated);
      setRenaming(null);
    } catch (err) {
      toast(errorText(err));
    }
  }

  async function remove() {
    if (!window.confirm('Delete this artwork? Print jobs that use it keep working only if it is not deleted.')) return;
    try {
      await api.del(`/api/brand/artwork/${configId}`);
      toast('Artwork deleted');
      navigate('/brand/bulk');
    } catch (err) {
      toast(errorText(err));
    }
  }

  const c = config.data;
  return (
    <>
      <PageHead
        title={c ? c.name : 'Artwork'}
        description={
          c ? (
            <>
              <Link to="/brand/bulk">Bulk labels &amp; artwork</Link> · {c.pages.length} page{c.pages.length === 1 ? '' : 's'} · the code is added on top; nothing else in your PDF changes
            </>
          ) : undefined
        }
        actions={
          c ? (
            <>
              <button type="button" className="btn" onClick={() => setRenaming(c.name)}>
                Rename
              </button>
              <button type="button" className="btn danger" onClick={() => void remove()}>
                Delete
              </button>
              <Link className="btn primary" to={`/brand/bulk?newJob=${c.id}`}>
                Create print job
              </Link>
            </>
          ) : undefined
        }
      />
      {renaming !== null ? (
        <form
          className="panel inline"
          style={{ alignItems: 'flex-end', marginBottom: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            void rename();
          }}
        >
          <div className="field">
            <label htmlFor="art-rename">Artwork name</label>
            <input id="art-rename" value={renaming} maxLength={120} onChange={(e) => setRenaming(e.target.value)} />
          </div>
          <div className="actions">
            <button type="submit" className="btn primary" disabled={!renaming.trim()}>
              Save name
            </button>
            <button type="button" className="btn" onClick={() => setRenaming(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : null}
      {config.error ? <ErrorNote message={config.error} onRetry={config.reload} /> : null}
      {!c && config.loading ? <Loading /> : null}
      {c ? (
        <>
          <ArtworkEditor config={c} adapter={adapter} onChange={(updated) => config.setData(() => updated)} />
          <SheetPanel
            config={c}
            onSave={async (sheet: Sheet) => {
              const updated = await api.patch<ArtworkConfig>(`/api/brand/artwork/${configId}`, { sheet });
              config.setData(() => updated);
            }}
          />
        </>
      ) : null}
    </>
  );
}
