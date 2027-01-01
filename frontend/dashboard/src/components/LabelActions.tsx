import { useState } from 'react';
import { useAction, useBrandApi } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { LabelAction, LabelStatus } from '../lib/types';
import ConfirmDialog from './ConfirmDialog';
import { useToast } from './ui';

/** What shoppers are told about a label in each status. */
export const LABEL_STATUS: Record<LabelStatus, { label: string; tone: 'ok' | 'warn' | 'bad'; note: string }> = {
  active: { label: 'In use', tone: 'ok', note: 'Shoppers see the normal answer' },
  flagged: { label: 'Flagged', tone: 'warn', note: 'Shoppers see Registered with a copies warning, and no offer' },
  blocked: { label: 'Blocked', tone: 'bad', note: 'Shoppers are told it was withdrawn' },
  withdrawn: { label: 'Withdrawn', tone: 'bad', note: 'Shoppers are told it was withdrawn' },
  not_active: { label: 'Not active yet', tone: 'warn', note: 'Shoppers are told so, until it is declared printed' },
};

/** The same, when the brand has also recalled the label. A label that is off is answered as off, recalled or not. */
export function labelForShoppers(status: LabelStatus, recalled?: boolean): (typeof LABEL_STATUS)[LabelStatus] {
  if (!recalled || (status !== 'active' && status !== 'flagged')) return LABEL_STATUS[status];
  return { label: 'Recalled', tone: 'bad', note: 'Shoppers see your recall notice' };
}

/** The actions each status allows, in the order they are offered. */
const ACTIONS_FOR: Record<LabelStatus, LabelAction[]> = {
  active: ['block'],
  flagged: ['clear_flag', 'block'],
  blocked: ['unblock'],
  withdrawn: [],
  not_active: [],
};

const ACTION_TEXT: Record<LabelAction, { button: string; busy: string; title: string; body: string; done: string; danger?: boolean }> = {
  block: {
    button: 'Block',
    busy: 'Blocking…',
    title: 'Block this label?',
    body: 'Every shopper who scans it from now on is told it was withdrawn, the original pack included. Do this when you are sure copies are out there. You can unblock it later.',
    done: 'Label blocked',
    danger: true,
  },
  unblock: {
    button: 'Unblock',
    busy: 'Unblocking…',
    title: 'Unblock this label?',
    body: 'Shoppers get the normal answer again, as before the block.',
    done: 'Label unblocked',
  },
  clear_flag: {
    button: 'Clear flag',
    busy: 'Clearing…',
    title: 'Clear the flag on this label?',
    body: 'Shoppers stop seeing the copies warning. The scans so far no longer count, so the label is flagged again only if new scans point at copies.',
    done: 'Flag cleared',
  },
};

/** Block, unblock or clear a label's flag: the same buttons and the same question on every page. Brand admins only. */
export default function LabelActions({
  id,
  serial,
  product,
  status,
  onChanged,
  onCloseAlert,
}: {
  id: number;
  serial: string | null;
  product: string | null;
  status: LabelStatus;
  onChanged(status: LabelStatus): void;
  /** Given where the label has an alert that is still open: the question then also offers to close it. */
  onCloseAlert?(): Promise<unknown>;
}) {
  const api = useBrandApi();
  const toast = useToast();
  const { isBrandAdmin } = useSession();
  const act = useAction();
  const [pending, setPending] = useState<LabelAction | null>(null);
  const [closeToo, setCloseToo] = useState(true);
  if (!isBrandAdmin) return null;

  const name = serial ?? `label ${id}`;
  const text = pending ? ACTION_TEXT[pending] : null;
  const offersClose = Boolean(onCloseAlert) && pending !== 'unblock';

  function close() {
    setPending(null);
    act.setError(null);
  }

  async function confirm() {
    if (!pending) return;
    const done = await act.run(() => api.post<{ pattern_id: number; label_status: LabelStatus }>(`/api/brand/labels/${id}/action`, { action: pending }));
    if (!done) return; // failed: the dialog shows why
    close();
    onChanged(done.label_status);
    let note = '';
    if (offersClose && closeToo && onCloseAlert) {
      note = await onCloseAlert().then(
        () => '. Alert closed',
        () => ". The alert couldn't be closed, please close it yourself",
      );
    }
    toast(`${ACTION_TEXT[pending].done}: ${name}${note}`);
  }

  return (
    <>
      {ACTIONS_FOR[status].map((action) => (
        <button
          key={action}
          type="button"
          className={`btn small${ACTION_TEXT[action].danger ? ' danger' : ''}`}
          aria-label={`${ACTION_TEXT[action].button} ${name}`}
          onClick={() => {
            setCloseToo(true);
            setPending(action);
          }}
        >
          {ACTION_TEXT[action].button}
        </button>
      ))}
      {text ? (
        <ConfirmDialog
          title={text.title}
          confirmLabel={text.button}
          busyLabel={text.busy}
          danger={text.danger}
          busy={act.busy}
          error={act.error}
          onCancel={close}
          onConfirm={() => void confirm()}
        >
          <p>
            <span className="mono">{name}</span>
            {product ? ` · ${product}` : ''}
          </p>
          <p>{text.body}</p>
          {offersClose ? (
            <label className="check">
              <input type="checkbox" checked={closeToo} onChange={(e) => setCloseToo(e.target.checked)} /> Close this alert too
            </label>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
