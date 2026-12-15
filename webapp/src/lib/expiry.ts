// Whether a pack is past its date. Decided on the device's own clock against the date printed on
// the label, so it needs nothing from the brand and no new data.
export type ExpiryState = { state: 'ok' } | { state: 'soon'; days: number } | { state: 'expired'; months: number };

const SOON_DAYS = 30;

export function expiryState(expiryDate: string | undefined, now = new Date()): ExpiryState {
  if (!expiryDate) return { state: 'ok' };
  const due = new Date(`${expiryDate}T23:59:59`);
  if (Number.isNaN(due.getTime())) return { state: 'ok' };
  const days = Math.floor((due.getTime() - now.getTime()) / 86_400_000);
  if (days < 0) {
    const months = Math.max(Math.round(-days / 30.44), 0);
    return { state: 'expired', months };
  }
  return days <= SOON_DAYS ? { state: 'soon', days } : { state: 'ok' };
}

export function expiredFor(months: number): string {
  if (months < 1) return 'less than a month ago';
  if (months === 1) return 'a month ago';
  if (months < 12) return `${months} months ago`;
  const years = Math.floor(months / 12);
  return years === 1 ? 'over a year ago' : `over ${years} years ago`;
}
