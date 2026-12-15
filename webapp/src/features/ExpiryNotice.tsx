import { formatMonthYear } from '../lib/format';
import { expiredFor, type ExpiryState } from '../lib/expiry';

/** An expired pack is told plainly, in the place a recall would sit. The verdict stays genuine:
 *  the code is real, the product is out of date. */
export function ExpiredNotice({ expiry, state }: { expiry: string; state: Extract<ExpiryState, { state: 'expired' }> }) {
  return (
    <section className="bg-bad-bg px-[18px] pb-4 pt-[22px]" aria-label="Expiry warning">
      <p className="text-[0.68rem] font-semibold uppercase tracking-[0.12em] text-bad-ink">Expired</p>
      <h1 className="mt-1.5 text-xl font-semibold text-bad-ink">Don't use this product</h1>
      <p className="mt-2 text-[0.85rem]">
        <span className="font-semibold text-ok-ink">✓ The code is genuine</span>
        <span className="text-ink"> — but this pack expired in {formatMonthYear(expiry)}, {expiredFor(state.months)}.</span>
      </p>
      <p className="mt-2.5 text-[0.85rem] text-ink">
        <b>What to do:</b> don't use it, and tell the shop you bought it from.
      </p>
    </section>
  );
}

/** Close to the date, but still usable: a quiet line rather than an alarm. */
export function ExpiringSoon({ expiry, days }: { expiry: string; days: number }) {
  return (
    <p className="mt-3 rounded-xl bg-warn-bg px-3 py-2 text-[0.8rem] text-ink">
      <b>Use by {formatMonthYear(expiry)}</b> — this pack expires in {days === 0 ? 'less than a day' : days === 1 ? 'a day' : `${days} days`}.
    </p>
  );
}
