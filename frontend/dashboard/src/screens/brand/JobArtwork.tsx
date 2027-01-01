import { useMemo, useRef } from 'react';
import { Link, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import PdfPreview from '../../components/PdfPreview';
import SheetPanel from '../../components/SheetPanel';
import { DetailHeader, ErrorNote, Loading, useToast } from '../../components/ui';
import { ApiError } from '../../lib/api';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { artChangeOpen, seenArt } from '../../lib/jobs';
import type { ArtworkConfig, PrintJob } from '../../lib/types';

/** A job whose printing has started: where its code is, to look at only. */
function FixedPlace({ art, base }: { art: ArtworkConfig; base: string }) {
  const api = useBrandApi();
  const proof = useLoad(() => api.bytes(`${base}/artwork/proof`), [api, base]);
  const { x_mm, y_mm, size_mm, page } = art.placement;
  return (
    <section className="panel" aria-labelledby="fixed-title">
      <header>
        <h3 id="fixed-title">Where the code is</h3>
        <span className="muted">{art.filename}</span>
      </header>
      <p>
        SecureCode of {size_mm} mm, {x_mm} mm from the left and {y_mm} mm from the top{art.pages.length > 1 ? ` of page ${page + 1}` : ''}.
      </p>
      {proof.loading ? <Loading label="Drawing the label…" /> : null}
      {proof.error ? <ErrorNote message={proof.error} onRetry={proof.reload} /> : null}
      <div style={{ marginTop: 12 }}>
        <PdfPreview bytes={proof.data ?? null} label="The artwork with a sample code where it prints. This picture is not for printing" maxWidth={420} />
      </div>
    </section>
  );
}

/** The artwork of one print job. A change here is for that job only; the brand's artwork and other jobs stay as they are. */
export default function JobArtwork() {
  const { id } = useParams();
  const jobId = Number(id);
  const api = useBrandApi();
  const toast = useToast();
  const base = `/api/brand/print-jobs/${jobId}`;
  const job = useLoad((signal) => api.get<PrintJob>(base, undefined, signal), [api, base]);
  const art = useLoad((signal) => api.get<ArtworkConfig>(`${base}/artwork`, undefined, signal), [api, base]);
  const keep = useAction();

  // Which version of the artwork this page shows: a save is refused when the printer changed it meanwhile.
  const seen = useRef('');
  seen.current = seenArt(art.data);
  const reloadArt = art.reload;
  const reloadJob = job.reload;
  const change = useMemo(() => {
    // After a refusal the page shows how things stand now.
    const checked = (save: Promise<ArtworkConfig>) =>
      save.catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 409) {
          reloadArt();
          reloadJob();
        }
        throw err;
      });
    return {
      patch: (body: unknown) => checked(api.patch<ArtworkConfig>(`${base}/artwork?${seen.current}`, body)),
      file: (form: FormData) => checked(api.putForm<ArtworkConfig>(`${base}/artwork/file?${seen.current}`, form)),
    };
  }, [api, base, reloadArt, reloadJob]);

  const adapter = useMemo<ArtworkAdapter>(
    () => ({
      loadPdf: () => api.bytes(`${base}/artwork/file`),
      save: (placement) => change.patch({ placement }),
      replace: (file) => {
        const form = new FormData();
        form.append('file', file);
        return change.file(form);
      },
      proof: () => api.download(`${base}/artwork/proof`, undefined, `proof-job-${jobId}.pdf`),
    }),
    [api, base, jobId, change],
  );

  function changed(updated: ArtworkConfig) {
    art.setData(() => updated);
    job.reload();
  }

  async function keepForNext() {
    const kept = await keep.run(() => api.post<ArtworkConfig>(`${base}/keep-artwork`, {}));
    if (!kept) return;
    toast(`The next print jobs with ${kept.name} start like this one`);
    job.reload();
  }

  const j = job.data;
  const error = job.error ?? art.error;
  const locked = j ? j.status === 'in_progress' || j.status === 'closed' : false;
  return (
    <>
      <DetailHeader
        back={j ? j.name : 'Print job'}
        backTo={`/brand/bulk/jobs/${jobId}`}
        title="Artwork of this job"
        meta={j ? `${j.name} · made from ${j.config_name}` : undefined}
      />
      {error ? (
        <ErrorNote
          message={error}
          onRetry={() => {
            job.reload();
            art.reload();
          }}
        />
      ) : null}
      {(job.loading && !j) || (art.loading && !art.data) ? <Loading /> : null}
      {j && locked ? (
        <p className="notice warn" style={{ marginBottom: 16 }}>
          {j.status === 'closed' ? 'This job is closed' : 'Printing has started'}, so the artwork of this job stays as it is. For the next jobs, change{' '}
          <Link to={`/brand/bulk/artwork/${j.config_id}`}>{j.config_name}</Link> itself.
        </p>
      ) : null}
      {j && art.data && locked ? <FixedPlace art={art.data} base={base} /> : null}
      {j && art.data && !locked ? (
        <div className="stack">
          <div className="banner">
            <span>A change here is for this job only. Other jobs, and the artwork {j.config_name}, stay as they are.</span>
            {artChangeOpen(j) ? (
              <button type="button" className="btn small" disabled={keep.busy} onClick={() => void keepForNext()}>
                {keep.busy ? 'Saving…' : 'Use it for future jobs too'}
              </button>
            ) : null}
          </div>
          {keep.error ? <ErrorNote message={keep.error} /> : null}
          {j.downloads.length > 0 ? (
            <p className="notice warn">Print files of this job were already downloaded. After a change, download them again and throw the old ones away.</p>
          ) : null}
          <div>
            <ArtworkEditor scope="job" config={art.data} adapter={adapter} onChange={changed} />
            <SheetPanel config={art.data} onSave={async (sheet) => changed(await change.patch({ sheet }))} />
          </div>
        </div>
      ) : null}
    </>
  );
}
