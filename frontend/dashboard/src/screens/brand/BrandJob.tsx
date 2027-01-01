import { useState, type FormEvent } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import DeclareLabels from '../../components/DeclareLabels';
import Dialog from '../../components/Dialog';
import Field, { FormError } from '../../components/Field';
import { CountTiles, DeclarationLog, StatusChip } from '../../components/JobAccounting';
import JobStepper, { ownPrint } from '../../components/JobStepper';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { Chip, DetailHeader, ErrorNote, Loading, useToast } from '../../components/ui';
import VendorSelect from '../../components/VendorSelect';
import { formatDate, formatDateTime, plural, todayIso } from '../../lib/format';
import { useAction, useBrandApi, useLoad } from '../../lib/hooks';
import { artChangeOpen, isFinished, isOverdue } from '../../lib/jobs';
import { useSession } from '../../lib/session';
import type { JobCounts, PrintJob } from '../../lib/types';

/** Who prints the job and by when. Nothing is offered to anyone until the button is pressed. */
function VendorDialog({ job, onSaved, onClose }: { job: PrintJob; onSaved(job: PrintJob, offered: boolean): void; onClose(): void }) {
  const api = useBrandApi();
  const save = useAction();
  // Labels that are declared are on paper already, so a printer must not get them again.
  const canReassign = (job.status === 'draft' || job.status === 'offered') && job.declarations.length === 0;
  const [vendorId, setVendorId] = useState(job.vendor_id);
  const [vendorName, setVendorName] = useState(job.vendor_name);
  const [due, setDue] = useState(job.due_on ?? '');
  const newVendor = vendorId !== job.vendor_id;
  const newDue = due !== (job.due_on ?? '');
  const offering = newVendor && vendorId !== null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!newVendor && !newDue) return onClose();
    const updated = await save.run(() =>
      api.patch<PrintJob>(`/api/brand/print-jobs/${job.id}`, { ...(newVendor ? { vendor_id: vendorId } : {}), ...(newDue ? { due_on: due || null } : {}) }),
    );
    if (updated) onSaved(updated, offering);
  }

  return (
    <Dialog
      title={canReassign ? 'Printing vendor and due date' : 'Due date'}
      busy={save.busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={save.busy}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={save.busy || (!newVendor && !newDue)}>
            {save.busy ? 'Saving…' : offering ? (vendorName ? `Offer to ${vendorName}` : 'Offer this job') : newVendor ? 'Take it back' : 'Save'}
          </button>
        </>
      }
    >
      {canReassign ? <VendorSelect id="job-vendor-edit" value={vendorId} current={{ id: job.vendor_id, name: job.vendor_name }}
          onChange={(chosen, name) => {
            setVendorId(chosen);
            setVendorName(name);
          }}
        /> : null}
      <Field id="job-due-edit" label="Due date" optional>
        <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      </Field>
      {due && newDue && due < todayIso() ? <p className="notice warn">This due date has already passed.</p> : null}
      {offering && job.downloads.length > 0 ? (
        <p className="notice warn">You have already downloaded print files of this job. Only offer it if you did not print them: the same labels would be printed twice.</p>
      ) : null}
      <p className="small muted">
        {offering
          ? `The vendor sees this job of ${plural(job.quantity, 'label')} as soon as you offer it. You can change the vendor until they accept.`
          : canReassign
            ? 'You can change the vendor until they accept the job.'
            : job.vendor_name
              ? `${job.vendor_name} has accepted this job, so it stays with them.`
              : 'Labels of this job are already declared, so it stays with you.'}
      </p>
      <FormError message={save.error} />
    </Dialog>
  );
}

export default function BrandJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const api = useBrandApi();
  const toast = useToast();
  const { isBrandAdmin } = useSession();
  const job = useLoad((signal) => api.get<PrintJob>(`/api/brand/print-jobs/${jobId}`, undefined, signal), [api, jobId]);
  const [editing, setEditing] = useState(false);
  /** Straight from the form that made the job: say what happens next, and show what was made. */
  const created = Boolean((useLocation().state as { created?: boolean } | null)?.created);

  const j = job.data;
  if (!j) {
    return (
      <>
        <DetailHeader back="Print jobs & artwork" backTo="/brand/bulk" title="Print job" />
        {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : <Loading />}
      </>
    );
  }

  const closed = j.status === 'closed';
  // A job with no vendor is printed by the brand itself, so the brand is the one who declares it.
  const ownLabels = j.vendor_id === null;
  // Once a vendor has accepted, the job stays with them: reassigning would strand their records.
  const canReassign = isBrandAdmin && (j.status === 'draft' || j.status === 'offered') && j.declarations.length === 0;
  const own = ownPrint(j);
  const finished = isFinished(j);
  /** Printing it yourself: first the file, then say what came out. */
  const ownStep = ownLabels && !j.legacy && !closed && !finished ? (own ? 'declare' : 'download') : null;

  /** Changed for this job by the vendor, and the brand hasn't decided what to do with it. */
  const vendorMoved = j.art_changed_by === 'vendor' && artChangeOpen(j);
  const artOpen = !closed && !finished && j.status !== 'in_progress';

  const declare = isBrandAdmin ? (
    <DeclareLabels
      job={j}
      allowed={['printed_ok', 'rejected', 'voided', 'unused_returned']}
      send={(body) => api.post<{ counts: JobCounts }>(`/api/brand/print-jobs/${jobId}/declarations`, body)}
      onDone={job.reload}
      lead={ownStep === 'declare'}
      intro="The codes are still off. When the labels are printed, say here what came out. Until then a scan says “Not active yet”."
    />
  ) : (
    <p className="notice warn">These codes are still off. Only a brand admin can declare them printed; until they do, a scan says “Not active yet”.</p>
  );
  const printFiles = closed ? null : (
    <PrintFiles
      job={j}
      lead={ownStep === 'download' && (created || !canReassign)}
      showFirst={created}
      preview={() => api.bytes(`/api/brand/print-jobs/${jobId}/files/0`, { preview: true })}
      download={async (index) => {
        const file = j.files[index];
        await api.download(`/api/brand/print-jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
        job.reload();
      }}
      downloadAll={async (onPart) => {
        // Also after an error: the parts that did arrive count as downloaded.
        try {
          await api.downloadZips(`/api/brand/print-jobs/${jobId}/files.zip`, `${j.name}_files.zip`, j.files.length, onPart);
        } finally {
          job.reload();
        }
      }}
    />
  );

  return (
    <>
      <DetailHeader
        back="Print jobs & artwork"
        backTo="/brand/bulk"
        title={j.name}
        status={
          <>
            <StatusChip job={j} /> {isOverdue(j) ? <Chip tone="bad">Past due</Chip> : null}
          </>
        }
        meta={
          <>
            {plural(j.quantity, 'label')} ·{' '}
            <span className="mono">
              {j.first_serial} → {j.last_serial}
            </span>
          </>
        }
        actions={
          <>
            {artOpen ? (
              <Link className="btn" to={`/brand/bulk/jobs/${jobId}/artwork`}>
                Adjust artwork placement
              </Link>
            ) : null}
            <Link className={finished ? 'btn primary' : 'btn'} to={`/brand/bulk/new?job=${jobId}`}>
              Print this product again
            </Link>
          </>
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      {j.legacy ? null : (
        <JobStepper
          job={j}
          perspective="brand"
          steps={own?.steps}
          next={own?.next ?? (j.status === 'draft' && !isBrandAdmin ? 'Waiting for a brand admin: they choose a printing vendor, or print these labels.' : undefined)}
          action={
            j.status === 'draft' && canReassign && !own ? (
              <button type="button" className={created ? 'btn' : 'btn primary'} onClick={() => setEditing(true)}>
                Choose a vendor
              </button>
            ) : undefined
          }
        />
      )}
      {created && ownLabels && !own ? (
        <p className="notice" style={{ marginBottom: 14 }}>
          {plural(j.quantity, 'label')} created. {j.quantity === 1 ? 'Its code is' : 'Their codes are'} still off: {j.quantity === 1 ? 'it starts working once the label is' : 'they start working once the labels are'} declared printed here.
        </p>
      ) : null}
      {vendorMoved ? (
        <p className="notice warn" style={{ marginBottom: 14 }}>
          {j.vendor_name ?? 'The vendor'} changed the artwork or the place of the code for this job. <Link to={`/brand/bulk/jobs/${jobId}/artwork`}>See it</Link>. Your artwork and other jobs are as they were.
        </p>
      ) : null}
      {j.needs_attention ? (
        <p className="notice error" role="alert" style={{ marginBottom: 14 }}>
          {plural(j.reconciliation?.unaccounted ?? j.counts?.unaccounted ?? 0, 'label was', 'labels were')} never accounted for when {j.vendor_name ?? 'the vendor'} closed this job. They have been switched off, so a scan of one
          will not verify. Ask the vendor what happened to them.
        </p>
      ) : null}
      {j.legacy ? (
        <p className="notice warn" style={{ marginBottom: 14 }}>
          This job was made before label accounting existed, so it has no printed / rejected counts.
        </p>
      ) : null}
      {ownStep === 'declare' ? <div style={{ marginBottom: 14 }}>{declare}</div> : null}
      {j.counts ? (
        <div style={{ marginBottom: 14 }}>
          <CountTiles counts={j.counts} closed={finished} />
          {finished ? null : (
            <p className="small muted" style={{ marginTop: 8 }}>
              <button type="button" className="link-btn" onClick={job.reload}>
                Refresh counts
              </button>{' '}
              · {ownLabels ? 'Updated as you declare what was printed.' : `Updated as ${j.vendor_name ?? 'the vendor'} declares what was printed.`}
            </p>
          )}
        </div>
      ) : null}
      <div className="grid split">
        <div className="stack">
          {ownStep === 'download' ? printFiles : null}
          {ownStep === 'download' ? declare : null}
          <DeclarationLog declarations={j.declarations} />
          {ownStep === 'download' ? null : printFiles}
          <DownloadLog downloads={j.downloads} />
        </div>
        <section className="panel" aria-labelledby="job-details-title">
          <header>
            <h3 id="job-details-title">Job details</h3>
            {isBrandAdmin && !closed && !finished ? (
              <button type="button" className="btn small" onClick={() => setEditing(true)}>
                {canReassign ? 'Change vendor or date' : 'Change due date'}
              </button>
            ) : null}
          </header>
          <dl className="kv">
            <dt>Product</dt>
            <dd>
              {j.product.name}
              {j.product.volume ? ` · ${j.product.volume}` : ''}
            </dd>
            <dt>Batch</dt>
            <dd className="mono">{j.product.batch_no}</dd>
            <dt>Expiry</dt>
            <dd>{formatDate(j.product.expiry_date)}</dd>
            <dt>Artwork</dt>
            <dd>
              {j.config_name}
              {j.prints ? (
                <div className="small muted">
                  {j.prints.width_mm} × {j.prints.height_mm} mm{j.prints.per_sheet > 1 ? `, ${j.prints.per_sheet} on each ${j.prints.paper} sheet` : j.prints.pages > 1 ? `, ${j.prints.pages} pages for every label` : ''}
                </div>
              ) : null}
              {artChangeOpen(j) ? <div className="small muted">Changed for this job</div> : null}
            </dd>
            <dt>Vendor</dt>
            <dd>{j.vendor_name ?? <span className="muted">{own ? 'None, you print it yourself' : 'Not chosen yet'}</span>}</dd>
            <dt>Press</dt>
            <dd>{j.press_name ?? <span className="muted">{own ? 'Your own printer' : 'Not chosen yet'}</span>}</dd>
            <dt>Due</dt>
            <dd>{j.due_on ? formatDate(j.due_on) : <span className="muted">No date</span>}</dd>
            <dt>Created</dt>
            <dd>
              {formatDateTime(j.created_at)} by {j.created_by}
            </dd>
            {j.closed_at ? (
              <>
                <dt>Closed</dt>
                <dd>
                  {formatDateTime(j.closed_at)}
                  {j.closed_by ? ` by ${j.closed_by}` : ''}
                  {j.attestation?.files_deleted && j.attestation.plates_destroyed ? (
                    <div className="small muted">They confirmed that the print files are deleted and any plates destroyed</div>
                  ) : null}
                </dd>
                {j.attestation?.note ? (
                  <>
                    <dt>Vendor's note</dt>
                    <dd style={{ overflowWrap: 'anywhere' }}>{j.attestation.note}</dd>
                  </>
                ) : null}
              </>
            ) : null}
          </dl>
          {canReassign || closed || own ? null : (
            <p className="small muted" style={{ marginTop: 12 }}>
              {j.vendor_name && j.status !== 'offered'
                ? `${j.vendor_name} has accepted this job, so it stays with them.`
                : j.vendor_name
                  ? `Offered to ${j.vendor_name}. Only a brand admin can change the vendor.`
                  : 'Only a brand admin can offer a job to a vendor.'}
            </p>
          )}
        </section>
      </div>
      {editing ? (
        <VendorDialog
          job={j}
          onClose={() => setEditing(false)}
          onSaved={(updated, offered) => {
            job.setData(() => updated);
            setEditing(false);
            toast(offered ? `Offered to ${updated.vendor_name ?? 'the vendor'}. They see it now.` : 'Job updated');
            job.reload();
          }}
        />
      ) : null}
    </>
  );
}
