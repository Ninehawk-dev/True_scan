import { useMemo, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import ArtworkEditor, { type ArtworkAdapter } from '../../components/ArtworkEditor';
import { CountTiles, DeclarationLog, OUTCOME_LABELS, StatusChip } from '../../components/JobAccounting';
import JobStepper from '../../components/JobStepper';
import { DownloadLog, PrintFiles } from '../../components/PrintFiles';
import { Chip, ErrorNote, Loading, PageHead, useToast } from '../../components/ui';
import { download, downloadZips, fetchBytes, request } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { ArtworkConfig, JobCounts, Outcome, Press, VendorJobDetail } from '../../lib/types';

function Accept({ jobId, onDone }: { jobId: number; onDone(): void }) {
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/vendor/presses', { signal }), []);
  const [pressId, setPressId] = useState('');
  const accept = useAction();
  const approved = (presses.data ?? []).filter((p) => p.status === 'approved');

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!pressId) return;
    const done = await accept.run(() => request('POST', `/api/vendor/jobs/${jobId}/accept`, { body: { press_id: Number(pressId) } }));
    if (done) onDone();
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="accept-title">
      <header style={{ margin: 0 }}>
        <h3 id="accept-title">Accept this job</h3>
        <span className="muted">Choose the press it will be printed on</span>
      </header>
      <div className="field">
        <label htmlFor="accept-press">Press</label>
        <select id="accept-press" value={pressId} onChange={(e) => setPressId(e.target.value)}>
          <option value="">Choose an approved press…</option>
          {approved.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {presses.data && approved.length === 0 ? (
          <span className="hint">
            You have no approved press yet. <Link to="/vendor/presses">Register a press</Link> and wait for approval.
          </span>
        ) : null}
      </div>
      {accept.error ? (
        <p className="notice error" role="alert">
          {accept.error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={accept.busy || !pressId}>
          {accept.busy ? 'Accepting…' : 'Accept job'}
        </button>
      </div>
    </form>
  );
}

function Declare({
  job,
  allowed,
  onDone,
}: {
  job: VendorJobDetail;
  allowed: Outcome[];
  onDone(counts: JobCounts): void;
}) {
  const toast = useToast();
  const [from, setFrom] = useState(job.first_serial);
  const [to, setTo] = useState(job.last_serial);
  const [outcome, setOutcome] = useState<Outcome>(allowed[0] ?? 'rejected');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const declare = useAction();
  const needsReason = outcome === 'rejected' || outcome === 'voided';
  const problem = !from.trim() || !to.trim() ? 'Enter the first and last serial.' : needsReason && reason.trim().length < 3 ? 'Say why these labels were rejected or voided.' : null;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (problem) return;
    const result = await declare.run(() =>
      request<{ counts: JobCounts }>('POST', `/api/vendor/jobs/${job.id}/declarations`, {
        body: { from_serial: from.trim(), to_serial: to.trim(), outcome, reason: reason.trim() || null, reference: reference.trim() || null },
      }),
    );
    if (!result) return;
    toast(`Declared ${OUTCOME_LABELS[outcome].toLowerCase()}`);
    setReason('');
    setReference('');
    onDone(result.counts);
  }

  // Most jobs print without a hitch: one confirmed click declares every label in the job printed OK.
  const [confirmAll, setConfirmAll] = useState(false);
  const nothingDeclared = job.counts ? job.counts.pending === job.counts.assigned : false;
  const quickAll = allowed.includes('printed_ok') && nothingDeclared;

  async function declareAllOk() {
    const result = await declare.run(() =>
      request<{ counts: JobCounts }>('POST', `/api/vendor/jobs/${job.id}/declarations`, {
        body: { from_serial: job.first_serial, to_serial: job.last_serial, outcome: 'printed_ok', reason: null, reference: null },
      }),
    );
    setConfirmAll(false);
    if (!result) return;
    toast('Declared every label printed OK');
    onDone(result.counts);
  }

  function fillFromFile(value: string) {
    const file = job.files[Number(value)];
    if (!file) return;
    setFrom(file.from_serial);
    setTo(file.to_serial);
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="declare-title">
      <header style={{ margin: 0 }}>
        <h3 id="declare-title">Declare what happened to a run of labels</h3>
        <span className="muted">Each label can be declared once</span>
      </header>
      {quickAll ? (
        <div className="notice ok" style={{ display: 'grid', gap: 8 }}>
          <b>Did every label print fine?</b>
          <span className="small">One click declares all {formatNumber(job.counts?.assigned ?? job.quantity)} labels printed OK. If some were spoiled, declare those below instead.</span>
          <div className="actions">
            {confirmAll ? (
              <>
                <button type="button" className="btn primary" disabled={declare.busy} onClick={() => void declareAllOk()}>
                  {declare.busy ? 'Saving…' : `Yes, all ${formatNumber(job.counts?.assigned ?? job.quantity)} printed OK`}
                </button>
                <button type="button" className="btn" disabled={declare.busy} onClick={() => setConfirmAll(false)}>
                  Not yet
                </button>
              </>
            ) : (
              <button type="button" className="btn primary" onClick={() => setConfirmAll(true)}>
                Everything printed OK
              </button>
            )}
          </div>
        </div>
      ) : null}
      <div className="inline">
        <div className="field">
          <label htmlFor="dec-outcome">What happened</label>
          <select id="dec-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
            {allowed.map((o) => (
              <option key={o} value={o}>
                {OUTCOME_LABELS[o]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="dec-file">Fill from a print file</label>
          <select id="dec-file" value="" onChange={(e) => fillFromFile(e.target.value)}>
            <option value="">Choose a file…</option>
            {job.files.map((f) => (
              <option key={f.index} value={f.index}>
                File {f.index + 1}: {f.from_serial} → {f.to_serial}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor="dec-from">First serial</label>
          <input id="dec-from" className="mono" value={from} onChange={(e) => setFrom(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="dec-to">Last serial</label>
          <input id="dec-to" className="mono" value={to} onChange={(e) => setTo(e.target.value)} />
        </div>
      </div>
      <div className="inline">
        <div className="field">
          <label htmlFor="dec-reason">Reason{needsReason ? '' : ' (optional)'}</label>
          <input id="dec-reason" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={needsReason ? 'e.g. Misprint, ink smear' : ''} />
        </div>
        <div className="field">
          <label htmlFor="dec-ref">Slip or reference (optional)</label>
          <input id="dec-ref" maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. destruction slip number" />
        </div>
      </div>
      {declare.error ? (
        <p className="notice error" role="alert">
          {declare.error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn primary" disabled={declare.busy || Boolean(problem)}>
          {declare.busy ? 'Saving…' : 'Declare'}
        </button>
        {problem ? <span className="small muted">{problem}</span> : null}
      </div>
      <p className="small muted">
        {allowed.includes('printed_ok')
          ? '"Printed OK" needs the print file for those labels to have been downloaded first. Declaring is permanent: it is logged and the brand sees it straight away.'
          : 'Your role can report rejected or voided labels. Your vendor admin declares what printed OK.'}
      </p>
    </form>
  );
}

function Close({ job, onDone }: { job: VendorJobDetail; onDone(): void }) {
  const [files, setFiles] = useState(false);
  const [plates, setPlates] = useState(false);
  const [note, setNote] = useState('');
  const close = useAction();
  const pending = job.counts?.pending ?? 0;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!files || !plates) return;
    const result = await close.run(() =>
      request('POST', `/api/vendor/jobs/${job.id}/close`, { body: { files_deleted: files, plates_destroyed: plates, note: note.trim() || null } }),
    );
    if (result) onDone();
  }

  return (
    <form className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="close-title">
      <header style={{ margin: 0 }}>
        <h3 id="close-title">Close this job</h3>
        <span className="muted">Final: the books are reconciled and the job can't reopen</span>
      </header>
      {pending > 0 ? (
        <p className="notice warn">
          {formatNumber(pending)} label{pending === 1 ? ' has' : 's have'} not been declared. Closing now marks {pending === 1 ? 'it' : 'them'} unaccounted and
          switches {pending === 1 ? 'it' : 'them'} off, and the brand is told. Declare them first if you can.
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
      <div className="field">
        <label htmlFor="close-note">Note (optional)</label>
        <input id="close-note" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
      {close.error ? (
        <p className="notice error" role="alert">
          {close.error}
        </p>
      ) : null}
      <div className="actions">
        <button type="submit" className="btn danger" disabled={close.busy || !files || !plates}>
          {close.busy ? 'Closing…' : 'Close job'}
        </button>
      </div>
      <p className="small muted">This asks for a fresh authenticator code.</p>
    </form>
  );
}

type StepState = 'done' | 'next' | 'later';

/** The four things a vendor does with a job, in order, with the one to do now marked and what this role can't do explained. */
export function jobSteps(job: VendorJobDetail, can: { accept: boolean; download: boolean; declareAll: boolean; close: boolean }) {
  const pending = job.counts?.pending ?? 0;
  const started = job.status === 'accepted' || job.status === 'in_progress' || job.status === 'closed';
  const downloaded = job.status === 'in_progress' || job.status === 'closed' || (job.downloads ?? []).length > 0;
  const raw = [
    { key: 'accept', title: 'Accept the job', done: started, locked: !can.accept && !started ? 'A vendor admin accepts jobs.' : null },
    { key: 'download', title: 'Download the print files', done: downloaded, locked: !can.download && !downloaded ? 'A vendor admin downloads the print files.' : null },
    {
      key: 'declare',
      title: 'Declare every label',
      done: started && pending === 0 && downloaded,
      locked: !can.declareAll ? 'Operators can report rejected or voided labels. A vendor admin declares what printed OK.' : null,
    },
    { key: 'close', title: 'Close the job', done: job.status === 'closed', locked: !can.close && job.status !== 'closed' ? 'A vendor admin closes the job.' : null },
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

function JobSteps({ job }: { job: VendorJobDetail }) {
  const { grants } = useSession();
  const steps = jobSteps(job, { accept: grants('job:accept'), download: grants('job:download'), declareAll: grants('job:declare'), close: grants('job:close') });
  return (
    <section className="panel" aria-labelledby="steps-title">
      <header>
        <h3 id="steps-title">Your steps</h3>
      </header>
      <ol className="job-steps">
        {steps.map((s) => (
          <li key={s.key} className={s.state}>
            <span className="dot" aria-hidden="true">
              {s.state === 'done' ? '✓' : ''}
            </span>
            <span className="what">
              {s.title}
              {s.locked && s.state !== 'done' ? <div className="small muted" style={{ fontWeight: 400 }}>{s.locked}</div> : null}
            </span>
            {s.state === 'next' ? <Chip tone={s.locked ? 'neutral' : 'warn'}>{s.locked ? 'Waiting on an admin' : 'Do this next'}</Chip> : null}
            {s.state === 'done' ? <Chip tone="ok">Done</Chip> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function VendorJob() {
  const { id } = useParams();
  const jobId = Number(id);
  const { grants } = useSession();
  const job = useLoad((signal) => request<VendorJobDetail>('GET', `/api/vendor/jobs/${jobId}`, { signal }), [jobId]);

  const adapter = useMemo<ArtworkAdapter>(
    () => ({
      loadPdf: () => fetchBytes(`/api/vendor/jobs/${jobId}/artwork`),
      save: (placement) => request<ArtworkConfig>('PATCH', `/api/vendor/jobs/${jobId}/placement`, { body: placement }),
      replace: (file) => {
        const form = new FormData();
        form.append('file', file);
        return request<ArtworkConfig>('PUT', `/api/vendor/jobs/${jobId}/artwork`, { form });
      },
      proof: () => download(`/api/vendor/jobs/${jobId}/proof`, undefined, `proof-job-${jobId}.pdf`),
    }),
    [jobId],
  );

  const j = job.data;
  const open = j?.status === 'accepted' || j?.status === 'in_progress';
  const canDeclareAll = grants('job:declare');
  const canDeclareWaste = grants('job:declare_reject');
  const outcomes: Outcome[] = canDeclareAll ? ['printed_ok', 'rejected', 'voided', 'unused_returned'] : canDeclareWaste ? ['rejected', 'voided'] : [];

  return (
    <>
      <PageHead
        title={j ? j.name : 'Print job'}
        description={
          j ? (
            <>
              <Link to="/vendor/jobs">Print jobs</Link> · {j.brand_name} · {formatNumber(j.quantity)} units ·{' '}
              <span className="mono">
                {j.first_serial} → {j.last_serial}
              </span>
              {j.due_on ? ` · due ${formatDate(j.due_on)}` : ''} · <StatusChip job={j} />
              {j.press_name ? ` · ${j.press_name}` : ''}
            </>
          ) : undefined
        }
      />
      {job.error ? <ErrorNote message={job.error} onRetry={job.reload} /> : null}
      {!j && job.loading ? <Loading /> : null}
      {j ? (
        <div className="stack">
          {j.legacy ? (
            <p className="notice warn">This job was made before label accounting existed, so it can be printed but not declared or closed here.</p>
          ) : null}
          {j.legacy ? null : <JobStepper job={j} perspective="vendor" />}
          {j.counts ? <CountTiles counts={j.counts} closed={j.status === 'closed'} /> : null}
          {j.legacy || j.status === 'closed' ? null : <JobSteps job={j} />}

          {j.status === 'offered' && grants('job:accept') ? <Accept jobId={jobId} onDone={job.reload} /> : null}
          {j.status === 'offered' && !grants('job:accept') ? (
            <p className="notice">This job is waiting for a vendor admin to accept it.</p>
          ) : null}

          {j.artwork && (j.status === 'offered' || j.status === 'accepted') ? (
            <ArtworkEditor config={j.artwork} adapter={adapter} onChange={(artwork) => job.setData((current) => ({ ...(current ?? j), artwork }))}>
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

          {open && !j.legacy && outcomes.length > 0 ? <Declare job={j} allowed={outcomes} onDone={job.reload} /> : null}

          {j.artwork && j.status !== 'offered' && j.status !== 'closed' && grants('job:download') ? (
            <PrintFiles
              job={j}
              download={async (index) => {
                const file = j.files[index];
                await download(`/api/vendor/jobs/${jobId}/files/${index}`, undefined, `${j.name}_${file?.from_serial}-${file?.to_serial}.pdf`);
                job.reload();
              }}
              downloadAll={async () => {
                await downloadZips(`/api/vendor/jobs/${jobId}/files.zip`, undefined, `${j.name}_files.zip`);
                job.reload();
              }}
            />
          ) : null}

          <DeclarationLog declarations={j.declarations} />

          {open && !j.legacy && grants('job:close') ? <Close job={j} onDone={job.reload} /> : null}

          {grants('job:download') ? <DownloadLog downloads={j.downloads} /> : null}
        </div>
      ) : null}
    </>
  );
}
