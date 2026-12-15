import { useMemo } from 'react';
import { Link, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { Chip, ErrorNote, Loading, PageHead } from '../../components/ui';
import { download, fetchBytes, request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useLoad } from '../../lib/hooks';
import type { ArtworkConfig, PartnerJobDetail } from '../../lib/types';

export default function PartnerJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const job = useLoad((signal) => request<PartnerJobDetail>('GET', `/api/partner/jobs/${jobId}`, { signal }), [jobId]);

  const adapter = useMemo<ArtworkAdapter>(
    () => ({
      loadPdf: () => fetchBytes(`/api/partner/jobs/${jobId}/artwork`),
      save: (placement) => request<ArtworkConfig>('PATCH', `/api/partner/jobs/${jobId}/placement`, { body: placement }),
      replace: (file) => {
        const form = new FormData();
        form.append('file', file);
        return request<ArtworkConfig>('PUT', `/api/partner/jobs/${jobId}/artwork`, { form });
      },
      proof: () => download(`/api/partner/jobs/${jobId}/proof`, undefined, `proof-job-${jobId}.pdf`),
    }),
    [jobId],
  );

  const j = job.data;
  return (
    <>
      <PageHead
        title={j ? j.name : 'Print job'}
        description={
          j ? (
            <>
              <Link to="/partner/jobs">Print jobs</Link> · {j.brand_name} · {formatNumber(j.quantity)} units ·{' '}
              <span className="mono">
                {j.first_serial} → {j.last_serial}
              </span>
              {j.due_on ? ` · due ${formatDate(j.due_on)}` : ''}
            </>
          ) : undefined
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      {!j && job.loading ? <Loading /> : null}
      {j ? (
        <div className="stack">
          <ArtworkEditor config={j.artwork} adapter={adapter} onChange={(artwork) => job.setData((current) => ({ ...(current ?? j), artwork }))}>
            <div className="list small">
              <div>
                <span>Position, size and rotation of the code</span>
                <Chip tone="ok">You can change</Chip>
              </div>
              <div>
                <span>Upload or replace the artwork PDF</span>
                <Chip tone="ok">You can change</Chip>
              </div>
              <div>
                <span>Quantity, serials and product details</span>
                <Chip tone="neutral">Set by brand</Chip>
              </div>
            </div>
            <p className="small muted">Placement changes apply to this artwork everywhere the brand uses it. Every download is logged for the brand.</p>
          </ArtworkEditor>
          <PrintFiles
            job={j}
            download={async (index) => {
              const file = j.files[index];
              await download(`/api/partner/jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
              job.reload();
            }}
          />
          <DownloadLog downloads={j.downloads} />
        </div>
      ) : null}
    </>
  );
}
