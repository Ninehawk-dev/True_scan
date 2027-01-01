import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import ConfirmDialog from '../../components/ConfirmDialog';
import DeclareLabels from '../../components/DeclareLabels';
import Field, { FormError, showFirstProblem } from '../../components/Field';
import { CountTiles, DeclarationLog, StatusChip } from '../../components/JobAccounting';
import JobStepper from '../../components/JobStepper';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { Chip, DetailHeader, ErrorNote, Loading, useToast } from '../../components/ui';
import { ApiError, download, downloadZips, fetchBytes, request } from '../../lib/api';
import { formatDate, plural } from '../../lib/format';
import { isOverdue, seenArt } from '../../lib/jobs';
import { openRanges, rangesInWords } from '../../lib/serials';
import { useAction, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { ArtworkConfig, JobCounts, Outcome, Press, VendorJobDetail } from '../../lib/types';

function Accept({ job, blocked, onDone }: { job: VendorJobDetail; blocked: string | null; onDone(): void }) {
  const toast = useToast();
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/vendor/presses', { signal }), []);
  const [picked, setPicked] = useState('');
  const [tried, setTried] = useState(false);
  const accept = useAction();
  const approved = (presses.data ?? []).filter((p) => p.status === 'approved');
  // With one approved press there is nothing to choose.
  const only = approved.length === 1 ? approved[0] : undefined;
  const pressId = only ? String(only.id) : picked;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (!pressId) return showFirstProblem(event.currentTarget);
    const done = await accept.run(() =>
      request('POST', `/api/vendor/jobs/${job.id}/accept`, { body: { press_id: Number(pressId) } }).catch((err: unknown) => {
        // The brand took the job back while this page was open.
        if (err instanceof ApiError && err.status === 404) throw new ApiError(404, `This job is no longer offered to you. Ask ${job.brand_name ?? 'the brand'}.`);
        throw err;
      }),
    );
    if (!done) return;
    toast(`Accepted on ${approved.find((p) => String(p.id) === pressId)?.name ?? 'your press'}. Next: check the placement, then download the print files`);
    onDone();
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="accept-title" noValidate>
      <header style={{ margin: 0 }}>
        <h3 id="accept-title">Accept this job</h3>
        <span className="muted">
          {plural(job.quantity, 'label')} for {job.brand_name ?? 'the brand'}
        </span>
      </header>
      {presses.error ? <ErrorNote message={presses.error} onRetry={presses.reload} /> : null}
      {presses.loading && !presses.data ? <Loading label="Looking up your presses…" /> : null}
      {presses.data && approved.length === 0 ? (
        <p className="notice warn">
          You have no approved press yet, so you can't accept a job. <Link to="/vendor/presses">Register a press</Link> and wait for approval.
        </p>
      ) : null}
      {only ? (
        <p>
          It will be printed on <b>{only.name}</b>, your approved press.
        </p>
      ) : null}
      {approved.length > 1 ? (
        <Field id="accept-press" label="Press" error={tried && !pressId && 'Choose the press it will be printed on.'}>
          <select value={picked} onChange={(e) => setPicked(e.target.value)}>
            <option value="">Choose an approved press…</option>
            {approved.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      {blocked ? <p className="notice warn">{blocked}</p> : null}
      <FormError message={accept.error} />
      {approved.length > 0 ? (
        <div className="actions">
          <button type="submit" className="btn primary" disabled={accept.busy || Boolean(blocked)}>
            {accept.busy ? 'Accepting…' : 'Accept job'}
          </button>
          <span className="small muted">Can't print this? Tell {job.brand_name ?? 'the brand'} before you accept.</span>
        </div>
      ) : null}
    </form>
  );
}

function Close({ job, onDone }: { job: VendorJobDetail; onDone(): void }) {
  const toast = useToast();
  const { account } = useSession();
  const [files, setFiles] = useState(false);
  const [plates, setPlates] = useState(false);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState(false);
  const close = useAction();
  const pending = job.counts?.pending ?? 0;
  const missing = plural(pending, 'label');
  const left = openRanges(job) ?? [];

  function submit(event: FormEvent) {
    event.preventDefault();
    setTried(true);
    if (!files || !plates) return;
    close.setError(null);
    setAsking(true);
  }

  async function confirmed() {
    const result = await close.run(() =>
      request('POST', `/api/vendor/jobs/${job.id}/close`, { body: { files_deleted: files, plates_destroyed: plates, note: note.trim() || null } }),
    );
    if (!result) return; // refused: the question stays open and says why
    setAsking(false);
    toast(pending > 0 ? `Job closed. ${missing} switched off` : 'Job closed. Every label is accounted for');
    onDone();
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="close-title" noValidate>
      <header style={{ margin: 0 }}>
        <h3 id="close-title">Close this job</h3>
        <span className="muted">The last step. A closed job can't reopen</span>
      </header>
      {pending > 0 ? (
        <p className="notice warn">
          {missing} {pending === 1 ? 'has' : 'have'} not been declared{left.length > 0 ? `: ${rangesInWords(left)}` : ''}. Closing now marks {pending === 1 ? 'it' : 'them'} unaccounted and switches {pending === 1 ? 'it' : 'them'} off, and the brand is told. Declare them first if you can.
        </p>
      ) : (
        <p className="notice ok">Every label is accounted for.</p>
      )}
      <div className="checklist">
        <label className="check" htmlFor="close-files">
          <input id="close-files" type="checkbox" checked={files} onChange={(e) => setFiles(e.target.checked)} />
          I have deleted this job's print files from every computer and printer.
        </label>
        <label className="check" htmlFor="close-plates">
          <input id="close-plates" type="checkbox" checked={plates} onChange={(e) => setPlates(e.target.checked)} />
          Any plates or screens made for it are destroyed.
        </label>
      </div>
      {tried && (!files || !plates) ? (
        <p className="field-error" role="alert">
          Tick both lines first. The brand sees that you confirmed them.
        </p>
      ) : null}
      <Field id="close-note" label="Note for the brand" optional>
        <input maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
      <div className="actions">
        <button type="submit" className={pending > 0 ? 'btn danger' : 'btn primary'}>
          Close job
        </button>
      </div>
      {asking ? (
        <ConfirmDialog
          title={pending > 0 ? `Close with ${missing} not declared?` : 'Close this job?'}
          confirmLabel={pending > 0 ? 'Close anyway' : 'Close job'}
          busyLabel="Closing…"
          danger={pending > 0}
          careful
          busy={close.busy}
          error={close.error}
          onCancel={() => setAsking(false)}
          onConfirm={() => void confirmed()}
        >
          {pending > 0 ? (
            <p>
              {left.length > 0 ? <span className="mono">{rangesInWords(left)}</span> : missing} {pending === 1 ? 'was' : 'were'} never declared. {pending === 1 ? 'Its code is' : 'Their codes are'} switched off for good, and {job.brand_name ?? 'the brand'} is told.
            </p>
          ) : (
            <p>Every label is accounted for. The print files can no longer be downloaded.</p>
          )}
          <p>A closed job can't be opened again.{account?.mfa_required ? ' This asks for a fresh code from your authenticator app.' : ''}</p>
        </ConfirmDialog>
      ) : null}
    </form>
  );
}

type StepKey = 'accept' | 'download' | 'declare' | 'close';
type StepState = 'done' | 'next' | 'later';

/** The four things a vendor does with a job, in order, with the one to do now marked and what this role can't do explained. */
export function jobSteps(job: VendorJobDetail, can: { accept: boolean; download: boolean; declareAll: boolean; close: boolean }) {
  const pending = job.counts?.pending ?? 0;
  const started = job.status === 'accepted' || job.status === 'in_progress' || job.status === 'closed';
  const taken = new Set((job.downloads ?? []).map((d) => d.file)).size;
  const files = job.files.length;
  const some = started && taken > 0 && taken < files && job.status !== 'closed';
  const downloaded = job.status === 'closed' || (started && pending === 0) || (taken > 0 && taken >= files);
  const raw: { key: StepKey; title: string; done: boolean; locked: string | null }[] = [
    { key: 'accept', title: 'Accept', done: started, locked: !can.accept && !started ? 'Waiting on a vendor admin: they accept jobs.' : null },
    { key: 'download', title: some ? `Download and print: ${taken} of ${files} files` : 'Download and print', done: downloaded, locked: !can.download && !downloaded ? 'Waiting on a vendor admin: they download the print files.' : null },
    {
      key: 'declare',
      title: 'Declare every label',
      done: started && pending === 0,
      locked: !can.declareAll ? 'Operators can report rejected or voided labels. A vendor admin declares what printed OK.' : null,
    },
    { key: 'close', title: 'Close the job', done: job.status === 'closed', locked: !can.close && job.status !== 'closed' ? 'Every label is declared. A vendor admin closes the job.' : null },
  ];
  let found = false;
  return raw.map((s): typeof s & { state: StepState } => {
    if (s.done) return { ...s, state: 'done' };
    if (!found) {
      found = true;
      return { ...s, state: 'next' };
    }
    return { ...s, state: 'later' };
  });
}

const STEPPER_STATE = { done: 'done', next: 'current', later: 'todo' } as const;

export default function VendorJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const { grants } = useSession();
  const job = useLoad((signal) => request<VendorJobDetail>('GET', `/api/vendor/jobs/${jobId}`, { signal }), [jobId]);

  const [moved, setMoved] = useState(false);

  // Which version of the artwork this page shows: a save is refused when the brand changed it meanwhile.
  const seen = useRef('');
  seen.current = seenArt(job.data?.artwork);
  const { reload } = job;
  const adapter = useMemo<ArtworkAdapter>(() => {
    // After a refusal the page shows how things stand now.
    const change = (method: 'PATCH' | 'PUT', path: string, what: { body?: unknown; form?: FormData }) =>
      request<ArtworkConfig>(method, `/api/vendor/jobs/${jobId}/${path}?${seen.current}`, what).catch((err: unknown) => {
        if (err instanceof ApiError && err.status === 409) reload();
        throw err;
      });
    return {
      loadPdf: () => fetchBytes(`/api/vendor/jobs/${jobId}/artwork`),
      save: (placement) => change('PATCH', 'placement', { body: placement }),
      replace: (file) => {
        const form = new FormData();
        form.append('file', file);
        return change('PUT', 'artwork', { form });
      },
      proof: () => download(`/api/vendor/jobs/${jobId}/proof`, undefined, `proof-job-${jobId}.pdf`),
    };
  }, [jobId, reload]);

  const j = job.data;
  if (!j) {
    return (
      <>
        <DetailHeader back="Print jobs" backTo="/vendor/jobs" title="Print job" />
        {job.error ? (
          <div className="grid" style={{ gap: 10, justifyItems: 'start' }}>
            <ErrorNote message={/not found|valid integer|must be a number/i.test(job.error) ? 'There is no such job, or it is not yours.' : job.error} onRetry={job.reload} />
            <Link to="/vendor/jobs">All print jobs</Link>
          </div>
        ) : (
          <Loading />
        )}
      </>
    );
  }

  const can = { accept: grants('job:accept'), download: grants('job:download'), declareAll: grants('job:declare'), close: grants('job:close') };
  const outcomes: Outcome[] = can.declareAll ? ['printed_ok', 'rejected', 'voided', 'unused_returned'] : grants('job:declare_reject') ? ['rejected', 'voided'] : [];
  const steps = jobSteps(j, can);
  const current = steps.find((s) => s.state === 'next');
  const started = j.status === 'accepted' || j.status === 'in_progress';
  const step = j.legacy ? 'download' : current?.key;
  const blocked = moved ? 'You moved the code but did not save it. Press “Save placement” or “Undo changes” below first.' : null;
  const facts = [
    j.product ? `${j.product.name}${j.product.volume ? `, ${j.product.volume}` : ''}` : null,
    j.product?.batch_no ? `batch ${j.product.batch_no}` : null,
    j.prints ? `label ${j.prints.width_mm} × ${j.prints.height_mm} mm` : null,
    j.prints && j.prints.per_sheet > 1 ? `${j.prints.per_sheet} on each ${j.prints.paper} sheet` : null,
    plural(j.files.length, 'PDF'),
    j.label_format === 'NH-C1' ? 'print in colour' : null,
  ].filter(Boolean);

  // What each step is done with. The one for now goes first; the others keep their usual order below it.
  const panels: { key: StepKey; panel: ReactNode }[] = [];
  if (j.status === 'offered' && can.accept) panels.push({ key: 'accept', panel: <Accept job={j} blocked={blocked} onDone={job.reload} /> });
  if (started && !j.legacy && outcomes.length > 0) {
    panels.push({
      key: 'declare',
      panel: (
        <DeclareLabels
          job={j}
          allowed={outcomes}
          send={(body) => request<{ counts: JobCounts }>('POST', `/api/vendor/jobs/${jobId}/declarations`, { body })}
          onDone={job.reload}
          lead={step === 'declare' || step === undefined}
          footnote={can.declareAll ? 'Every declaration is logged, and the brand sees it straight away.' : undefined}
        />
      ),
    });
  }
  if (j.artwork && started && can.download) {
    panels.push({
      key: 'download',
      panel: (
        <PrintFiles
          job={j}
          lead={step === 'download'}
          blocked={blocked}
          once="After the first download the place of the code can't be changed."
          preview={() => fetchBytes(`/api/vendor/jobs/${jobId}/files/0`, { preview: true })}
          download={async (index) => {
            const file = j.files[index];
            await download(`/api/vendor/jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
            job.reload();
          }}
          downloadAll={async (onPart) => {
            // Also after an error: the parts that did arrive count as downloaded.
            try {
              await downloadZips(`/api/vendor/jobs/${jobId}/files.zip`, undefined, `${j.name}_files.zip`, j.files.length, onPart);
            } finally {
              job.reload();
            }
          }}
        />
      ),
    });
  }
  if (started && !j.legacy && can.close) panels.push({ key: 'close', panel: <Close job={j} onDone={job.reload} /> });
  const now = panels.find((p) => p.key === step);
  const panel = (key: StepKey) => (key === now?.key ? null : panels.find((p) => p.key === key)?.panel);

  return (
    <>
      <DetailHeader
        back="Print jobs"
        backTo="/vendor/jobs"
        title={j.name}
        status={
          <>
            <StatusChip job={j} reader="vendor" /> {isOverdue(j) ? <Chip tone="bad">Past due</Chip> : null}
          </>
        }
        meta={
          <>
            {plural(j.quantity, 'label')}
            {j.brand_name ? ` for ${j.brand_name}` : ''} ·{' '}
            <span className="mono">
              {j.first_serial} → {j.last_serial}
            </span>
            {j.press_name ? ` · ${j.press_name}` : ''}
            {j.due_on ? ` · due ${formatDate(j.due_on)}` : ''}
            <br />
            {facts.join(' · ')}
          </>
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      <div className="stack">
        {j.legacy ? (
          <p className="notice warn">This job was made before label accounting existed, so it can be printed but not declared or closed here.</p>
        ) : (
          <JobStepper job={j} perspective="vendor" steps={steps.map((s) => ({ label: s.title, state: STEPPER_STATE[s.state] }))} next={current?.locked ?? undefined} />
        )}
        {now?.panel}

        {j.artwork && (j.status === 'offered' || j.status === 'accepted') ? (
          <ArtworkEditor scope="job" config={j.artwork} adapter={adapter} onDirty={setMoved} onChange={(artwork) => job.setData((held) => ({ ...(held ?? j), artwork }))}>
            <div className="list small">
              <div>
                <span>Position, size and rotation of the code and the QR</span>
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
            <p className="small muted">Placement can change until the first print file is downloaded. Every download is logged for the brand.</p>
          </ArtworkEditor>
        ) : null}

        {panel('download')}
        {panel('declare')}
        {panel('close')}
        {j.counts ? <CountTiles counts={j.counts} closed={j.status === 'closed'} /> : null}
        <DeclarationLog declarations={j.declarations} />
        {can.download ? <DownloadLog downloads={j.downloads} /> : null}
      </div>
    </>
  );
}
