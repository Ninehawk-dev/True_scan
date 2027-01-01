import { useRef, useState, type FormEvent } from 'react';
import { Chip, Empty, ErrorNote, Loading, PageHead, useToast, type Tone } from '../../components/ui';
import { request } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useAction, useLoad } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Press, PressStatus, PressTechnology } from '../../lib/types';

export const TECHNOLOGY_LABELS: Record<PressTechnology, string> = {
  offset: 'Offset',
  flexo: 'Flexo',
  gravure: 'Gravure',
  digital_toner: 'Digital (toner)',
  digital_inkjet: 'Digital (inkjet)',
  other: 'Other',
};

export const PRESS_STATUS: Record<PressStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  rejected: { label: 'Not approved', tone: 'bad' },
};

export default function Presses() {
  const toast = useToast();
  const { grants } = useSession();
  const canManage = grants('press:manage');
  const presses = useLoad((signal) => request<Press[]>('GET', '/api/vendor/presses', { signal }), []);
  const [draft, setDraft] = useState({ name: '', technology: 'offset' as PressTechnology, dpi: '', substrate: '', notes: '' });
  const [again, setAgain] = useState<Press | null>(null);
  const add = useAction();

  const form = useRef<HTMLFormElement>(null);

  function fixAndSendAgain(p: Press) {
    add.setError(null);
    setTimeout(() => {
      form.current?.scrollIntoView?.({ block: 'nearest' });
      form.current?.querySelector('input')?.focus();
    }, 0);
    setAgain(p);
    setDraft({ name: p.name, technology: p.technology, dpi: p.dpi ? String(p.dpi) : '', substrate: p.substrate ?? '', notes: p.notes ?? '' });
  }

  function cancelAgain() {
    setAgain(null);
    setDraft({ name: '', technology: 'offset', dpi: '', substrate: '', notes: '' });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const dpi = draft.dpi.trim() ? Number(draft.dpi) : null;
    const body = { name: draft.name.trim(), technology: draft.technology, dpi, substrate: draft.substrate.trim() || null, notes: draft.notes.trim() || null };
    const created = await add.run(() =>
      again ? request<Press>('POST', `/api/vendor/presses/${again.id}/resubmit`, { body }) : request<Press>('POST', '/api/vendor/presses', { body }),
    );
    if (!created) return;
    toast(again?.status === 'pending' ? `${created.name} corrected` : `${created.name} sent for approval`);
    setAgain(null);
    setDraft({ name: '', technology: 'offset', dpi: '', substrate: '', notes: '' });
    presses.reload();
  }

  const rows = presses.data ?? [];
  const dpiBad = draft.dpi.trim() !== '' && !(Number(draft.dpi) >= 72 && Number(draft.dpi) <= 4800);
  return (
    <>
      <PageHead
        title="Presses"
        description={canManage ? 'You accept jobs on a press that TrueScan has approved. Each press is checked once before it prints labels.' : 'The presses your company prints labels on. Your vendor admin adds them.'}
      />
      <div className={canManage ? 'grid split' : undefined}>
        <section className="panel scroll" aria-labelledby="presses-title">
          <header>
            <h3 id="presses-title">Your presses</h3>
          </header>
          {presses.error ? <ErrorNote message={presses.error} onRetry={presses.reload} /> : null}
          {presses.loading && !presses.data ? <Loading /> : null}
          {presses.data && rows.length === 0 ? <Empty>No presses registered yet.</Empty> : null}
          {rows.length > 0 ? (
            <table className="cards">
              <thead>
                <tr>
                  <th>Press</th>
                  <th>Technology</th>
                  <th>Status</th>
                  <th>Added</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <b>{p.name}</b>
                      {p.substrate ? <div className="small muted">{p.substrate}</div> : null}
                    </td>
                    <td data-label="Technology">
                      {TECHNOLOGY_LABELS[p.technology] ?? p.technology}
                      <div className="small muted">{p.dpi ? `${p.dpi} dpi` : 'Resolution not given'}</div>
                    </td>
                    <td className="wrap narrow">
                      <Chip tone={PRESS_STATUS[p.status]?.tone ?? 'neutral'}>{PRESS_STATUS[p.status]?.label ?? p.status}</Chip>
                      {p.status === 'rejected' ? (
                        <div className="small" style={{ marginTop: 3 }}>
                          <b>Why:</b> {p.decision_note || 'No reason was given.'}
                        </div>
                      ) : p.decision_note ? (
                        <div className="small muted">{p.decision_note}</div>
                      ) : null}
                      {p.status === 'pending' && p.previous_decision_note ? <div className="small muted">Earlier answer: {p.previous_decision_note}</div> : null}
                      {p.status === 'pending' && canManage ? (
                        <button type="button" className="btn small" style={{ marginTop: 6 }} onClick={() => fixAndSendAgain(p)}>
                          Correct
                        </button>
                      ) : null}
                      {p.status === 'rejected' && canManage ? (
                        <button type="button" className="btn small" style={{ marginTop: 6 }} onClick={() => fixAndSendAgain(p)}>
                          Fix and send again
                        </button>
                      ) : null}
                    </td>
                    <td data-label="Added">{formatDate(p.created_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </section>

        {canManage ? (
          <form ref={form} className="panel grid" style={{ gap: 12 }} onSubmit={submit} aria-labelledby="press-add-title">
            <h3 id="press-add-title">{again ? (again.status === 'pending' ? `Correct ${again.name}` : `Send ${again.name} again`) : 'Register a press'}</h3>
            {again?.status === 'pending' ? (
              <p className="notice">
                It is still waiting for approval. What you change here is what gets checked.{' '}
                <button type="button" className="link-btn" onClick={cancelAgain}>
                  Cancel
                </button>
              </p>
            ) : again ? (
              <p className="notice warn">
                It was not approved{again.decision_note ? `: ${again.decision_note.replace(/[.\s]+$/, '')}.` : '.'} Correct the details below, then send it for approval again.{' '}
                <button type="button" className="link-btn" onClick={cancelAgain}>
                  Cancel
                </button>
              </p>
            ) : null}
            <div className="field">
              <label htmlFor="press-name">Name</label>
              <input id="press-name" maxLength={120} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Heidelberg SM 52, line 2" />
            </div>
            <div className="inline">
              <div className="field">
                <label htmlFor="press-tech">Technology</label>
                <select id="press-tech" value={draft.technology} onChange={(e) => setDraft({ ...draft, technology: e.target.value as PressTechnology })}>
                  {(Object.keys(TECHNOLOGY_LABELS) as PressTechnology[]).map((t) => (
                    <option key={t} value={t}>
                      {TECHNOLOGY_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor="press-dpi">Resolution in dpi (optional)</label>
                <input id="press-dpi" type="number" min={72} max={4800} value={draft.dpi} onChange={(e) => setDraft({ ...draft, dpi: e.target.value })} />
              </div>
            </div>
            <div className="field">
              <label htmlFor="press-substrate">Material it prints on (optional)</label>
              <input id="press-substrate" maxLength={120} value={draft.substrate} onChange={(e) => setDraft({ ...draft, substrate: e.target.value })} placeholder="e.g. coated paper, BOPP film" />
            </div>
            <div className="field">
              <label htmlFor="press-notes">Notes (optional)</label>
              <textarea id="press-notes" maxLength={500} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
            </div>
            {add.error ? (
              <p className="notice error" role="alert">
                {add.error}
              </p>
            ) : null}
            <button type="submit" className="btn primary" disabled={add.busy || !draft.name.trim() || dpiBad}>
              {add.busy ? 'Sending…' : again?.status === 'pending' ? 'Save' : again ? 'Send for approval again' : 'Send for approval'}
            </button>
            {dpiBad ? <span className="small muted">Resolution should be between 72 and 4800 dpi.</span> : null}
          </form>
        ) : null}
      </div>
    </>
  );
}
