import { useState, type FormEvent } from 'react';
import { useAction } from '../lib/hooks';
import { formatNumber } from '../lib/format';
import type { JobCounts, Outcome, PrintFile } from '../lib/types';
import { OUTCOME_LABELS } from './JobAccounting';
import { useToast } from './ui';

/** The part of a job the declare form needs, so a vendor's view and a brand's own job both fit. */
export interface DeclarableJob {
  quantity: number;
  first_serial: string;
  last_serial: string;
  counts: JobCounts | null;
  files: PrintFile[];
}

export interface DeclareBody {
  from_serial: string;
  to_serial: string;
  outcome: Outcome;
  reason: string | null;
  reference: string | null;
}

/**
 * Say what happened to a run of labels. Used by a printing vendor, and by a brand that prints its own
 * labels: until a label is declared printed OK its code is not active, so a scan of it cannot pass.
 */
export default function DeclareLabels({
  job,
  allowed,
  send,
  onDone,
  footnote,
}: {
  job: DeclarableJob;
  allowed: Outcome[];
  /** Posts the declaration to the right endpoint for whoever is signed in. */
  send(body: DeclareBody): Promise<{ counts: JobCounts }>;
  onDone(counts: JobCounts): void;
  footnote?: string;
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
      send({ from_serial: from.trim(), to_serial: to.trim(), outcome, reason: reason.trim() || null, reference: reference.trim() || null }),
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
      send({ from_serial: job.first_serial, to_serial: job.last_serial, outcome: 'printed_ok', reason: null, reference: null }),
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
      {footnote ? <p className="small muted">{footnote}</p> : null}
    </form>
  );
}
