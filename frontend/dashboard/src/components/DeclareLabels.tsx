import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAction } from '../lib/hooks';
import { formatNumber, plural } from '../lib/format';
import { completeSerial, countRange, openRanges, placeInFile, printableRanges, rangesInWords, unitsIn, type SerialRange } from '../lib/serials';
import type { Declaration, DownloadEntry, JobCounts, Outcome, PrintFacts, PrintFile } from '../lib/types';
import { useUnsaved } from '../lib/unsaved';
import ConfirmDialog from './ConfirmDialog';
import Field, { showFirstProblem } from './Field';
import { OUTCOME_LABELS } from './JobAccounting';
import { useToast } from './ui';

/** The part of a job the declare form needs, so a vendor's view and a brand's own job both fit. */
export interface DeclarableJob {
  quantity: number;
  first_serial: string;
  last_serial: string;
  counts: JobCounts | null;
  files: PrintFile[];
  prints?: PrintFacts | null;
  downloads?: DownloadEntry[];
  declarations?: Declaration[];
}

export interface DeclareBody {
  from_serial: string;
  to_serial: string;
  outcome: Outcome;
  reason: string | null;
  reference: string | null;
}

interface Asking {
  outcome: Outcome;
  ranges: SerialRange[];
  reason: string | null;
  reference: string | null;
}

const WHAT_IT_MEANS: Record<Outcome, string> = {
  printed_ok: 'They are switched on: a shopper who scans one gets an answer.',
  rejected: 'They are switched off, because they came out badly.',
  voided: 'They are switched off, because they were cancelled or destroyed.',
  unused_returned: 'They are switched off, because they were not used.',
};

/** What the button will do, and what the message says it did. */
function inWords(outcome: Outcome, labels: string): { title: string; button: string; done: string } {
  switch (outcome) {
    case 'printed_ok':
      return { title: `Declare ${labels} printed OK?`, button: `Yes, ${labels} printed OK`, done: `${labels} declared printed OK` };
    case 'rejected':
      return { title: `Reject ${labels}?`, button: `Reject ${labels}`, done: `Rejected ${labels}` };
    case 'voided':
      return { title: `Void ${labels}?`, button: `Void ${labels}`, done: `Voided ${labels}` };
    default:
      return { title: `Mark ${labels} as not used?`, button: `Mark ${labels} as not used`, done: `${labels} marked as not used` };
  }
}

/**
 * Say what happened to the labels of a job. Used by a printing vendor, and by a brand that prints its own
 * labels: until a label is declared printed OK its code is not active, so a scan of it cannot pass.
 * Every declaration is permanent, so it always asks once and names the labels.
 */
export default function DeclareLabels({
  job,
  allowed,
  send,
  onDone,
  lead,
  intro,
  footnote,
}: {
  job: DeclarableJob;
  allowed: Outcome[];
  /** Posts the declaration to the right endpoint for whoever is signed in. */
  send(body: DeclareBody): Promise<{ counts: JobCounts }>;
  /** Called after every attempt, also a refused one: someone else may have declared labels meanwhile. */
  onDone(): void;
  /** Declaring is the step the job is on, so its button is the blue one. */
  lead?: boolean;
  /** One sentence above the buttons. */
  intro?: string;
  footnote?: string;
}) {
  const toast = useToast();
  const canSayPrinted = allowed.includes('printed_ok');
  const open = openRanges(job);
  const printable = printableRanges(job);
  const missing = printable?.missing ?? null;
  const pending = job.counts?.pending ?? job.quantity;
  // Serials that don't simply count up: the whole job is offered, and the engine checks it.
  const ready = printable?.ranges ?? [{ from: job.first_serial, to: job.last_serial, units: pending }];
  const readyUnits = unitsIn(ready);

  // Most jobs print without a hitch, so that is one button. The form is for the labels that didn't.
  const [detailed, setDetailed] = useState(!canSayPrinted);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [toTouched, setToTouched] = useState(false);
  const [outcome, setOutcome] = useState<Outcome>(allowed.includes('rejected') ? 'rejected' : (allowed[0] ?? 'rejected'));
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const [asking, setAsking] = useState<Asking | null>(null);
  const declare = useAction();
  const title = useRef<HTMLHeadingElement>(null);
  const what = useRef<HTMLSelectElement>(null);
  const wasDetailed = useRef(detailed);
  // The button that was pressed is gone when the form opens or closes, so the keyboard goes on from what came instead.
  useEffect(() => {
    if (wasDetailed.current === detailed) return;
    wasDetailed.current = detailed;
    (detailed ? what : title).current?.focus();
  }, [detailed]);
  const [finished, setFinished] = useState(0);
  useEffect(() => {
    if (finished) title.current?.focus();
  }, [finished]);
  useUnsaved(detailed && Boolean(from.trim() || reason.trim() || reference.trim()));

  const last = toTouched ? to : from; // one spoiled label is one number, not two
  const first = completeSerial(from, job.first_serial);
  const end = completeSerial(last, job.first_serial);
  const inForm = from.trim() ? countRange(first, end) : null;
  const labels = inForm === null ? 'these labels' : plural(inForm, 'label');
  const needsReason = outcome === 'rejected' || outcome === 'voided';
  const backwards = Boolean(from.trim() && last.trim()) && inForm === null && countRange(end, first) !== null;
  const problems = {
    from: from.trim() ? null : 'Enter the serial of the first label.',
    to: !last.trim() ? 'Enter the serial of the last label.' : backwards ? 'The first serial must come before the last one.' : null,
    reason: needsReason && reason.trim().length < 3 ? 'Say what went wrong, in a few words.' : null,
  };
  const place = from.trim() ? placeInFile(first, job.files, job.prints) : null;

  function ask(next: Asking) {
    declare.setError(null);
    setAsking(next);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTried(true);
    if (problems.from || problems.to || problems.reason) return showFirstProblem(event.currentTarget);
    ask({
      outcome,
      ranges: [{ from: first, to: end, units: inForm ?? 0 }],
      reason: reason.trim() || null,
      reference: reference.trim() || null,
    });
  }

  async function confirmed(asked: Asking) {
    let left = asked.ranges;
    const result = await declare.run(async () => {
      // Labels between spoiled ones are several ranges: one request each, and what went through stays done.
      for (const range of asked.ranges) {
        await send({ from_serial: range.from, to_serial: range.to, outcome: asked.outcome, reason: asked.reason, reference: asked.reference });
        left = left.slice(1);
      }
      return true;
    });
    onDone();
    if (!result) {
      // Refused: the question stays open, says why, and is now only about what is left.
      setAsking({ ...asked, ranges: left });
      return;
    }
    setAsking(null);
    const units = unitsIn(asked.ranges);
    toast(`${inWords(asked.outcome, units ? plural(units, 'label') : 'Labels').done}: ${rangesInWords(asked.ranges)}`);
    setFrom('');
    setTo('');
    setToTouched(false);
    setReason('');
    setReference('');
    setTried(false);
    if (canSayPrinted) setDetailed(false);
    setFinished((n) => n + 1);
  }

  function fillFromFile(value: string) {
    const file = job.files[Number(value)];
    if (!value || !file) return;
    setFrom(file.from_serial);
    setTo(file.to_serial);
    setToTouched(true);
  }

  const askedUnits = asking ? unitsIn(asking.ranges) : 0;
  const words = asking ? inWords(asking.outcome, askedUnits ? plural(askedUnits, 'label') : 'these labels') : null;
  const everything = readyUnits === job.quantity;

  return (
    <section className="panel grid" style={{ gap: 12 }} aria-labelledby="declare-title">
      <header style={{ margin: 0 }}>
        <h3 id="declare-title" ref={title} tabIndex={-1}>Declare what was printed</h3>
        <span className="muted">{pending > 0 ? `${plural(pending, 'label')} still to declare` : 'All done'}</span>
      </header>

      {pending === 0 ? <p className="notice ok">Every label is declared.</p> : null}
      {pending > 0 && intro ? <p>{intro}</p> : null}
      {pending > 0 && open && open.length > 0 ? (
        <p>
          Still to declare: <span className="mono">{rangesInWords(open)}</span>
        </p>
      ) : null}

      {pending === 0 ? null : detailed ? (
        <form className="grid" style={{ gap: 12 }} onSubmit={submit} noValidate>
          <div className="inline">
            <Field id="dec-outcome" label="What happened">
              <select ref={what} value={outcome} onChange={(e) => setOutcome(e.target.value as Outcome)}>
                {allowed.map((o) => (
                  <option key={o} value={o}>
                    {OUTCOME_LABELS[o]}
                  </option>
                ))}
              </select>
            </Field>
            {job.files.length > 1 ? (
              <Field id="dec-file" label="A whole print file" optional>
                <select value="" onChange={(e) => fillFromFile(e.target.value)}>
                  <option value="">Choose a file…</option>
                  {job.files.map((f) => (
                    <option key={f.index} value={f.index}>
                      File {f.index + 1}: {f.from_serial} → {f.to_serial}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          <div className="inline">
            <Field
              id="dec-from"
              label="First serial"
              error={tried && problems.from}
              hint={
                place
                  ? `That is page ${formatNumber(place.page)} of file ${place.file}${place.place ? `, label ${place.place} on the sheet` : ''}.`
                  : 'The number alone is enough, such as 27.'
              }
            >
              <input className="mono" autoComplete="off" value={from} placeholder={job.first_serial} onChange={(e) => setFrom(e.target.value)} onBlur={() => from.trim() && setFrom(first)} />
            </Field>
            <Field
              id="dec-to"
              label="Last serial"
              error={(tried || toTouched) && problems.to}
              hint={inForm === null ? 'The same as the first for one label.' : plural(inForm, 'label')}
            >
              <input
                className="mono"
                autoComplete="off"
                value={last}
                onChange={(e) => {
                  setTo(e.target.value);
                  setToTouched(true);
                }}
                onBlur={() => toTouched && to.trim() && setTo(end)}
              />
            </Field>
          </div>
          <div className="inline">
            <Field id="dec-reason" label="Reason" optional={!needsReason} error={tried && problems.reason}>
              <input maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={needsReason ? 'e.g. Misprint, ink smear' : ''} />
            </Field>
            <Field id="dec-ref" label="Slip or reference" optional>
              <input maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="e.g. destruction slip number" />
            </Field>
          </div>
          <div className="actions">
            <button type="submit" className={outcome === 'printed_ok' ? 'btn primary' : 'btn danger'}>
              {outcome === 'printed_ok' ? `Declare ${labels} printed OK` : inWords(outcome, labels).button}
            </button>
            {canSayPrinted ? (
              <button type="button" className="btn" onClick={() => setDetailed(false)}>
                Back
              </button>
            ) : null}
          </div>
        </form>
      ) : (
        <>
          {missing ? (
            <p className="muted">
              {job.files.length > 1 ? `Print file ${missing.index + 1}` : 'The print file'} (<span className="mono">{missing.from_serial}</span> to <span className="mono">{missing.to_serial}</span>) is not
              downloaded yet. Labels can be declared printed once their file is.
            </p>
          ) : null}
          <div className="actions">
            {ready.length > 0 ? (
              <button
                type="button"
                className={lead === false ? 'btn' : 'btn primary'}
                onClick={() => ask({ outcome: 'printed_ok', ranges: ready, reason: null, reference: null })}
              >
                {everything ? `All ${formatNumber(readyUnits)} printed OK` : readyUnits === pending ? `The other ${formatNumber(readyUnits)} printed OK` : `These ${formatNumber(readyUnits)} printed OK`}
              </button>
            ) : null}
            <button type="button" className="btn" onClick={() => setDetailed(true)}>
              Some were spoiled or not used
            </button>
          </div>
        </>
      )}
      {footnote && pending > 0 ? <p className="small muted">{footnote}</p> : null}

      {asking && words ? (
        <ConfirmDialog
          title={words.title}
          confirmLabel={words.button}
          busyLabel="Declaring…"
          danger={asking.outcome !== 'printed_ok'}
          careful
          busy={declare.busy}
          error={declare.error}
          onCancel={() => setAsking(null)}
          onConfirm={() => void confirmed(asking)}
        >
          <p>
            <span className="mono">{rangesInWords(asking.ranges)}</span>. {WHAT_IT_MEANS[asking.outcome]}
          </p>
          <p>This can't be undone.</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
