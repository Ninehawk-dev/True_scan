// What each recorded action means, in the words people use, with names instead of numbers.
import { OUTCOME_LABELS } from '../components/JobAccounting';
import { formatDate, plural, PERMISSION_SHORT, ROLE_LABELS } from './format';
import type { AuditEvent, BrandActivityEvent, Outcome } from './types';

type Values = Record<string, unknown>;
type Words = (e: BrandActivityEvent) => string;
export type Reader = 'brand' | 'vendor';

const values = (v: unknown): Values => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Values) : {});
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

/** The name of the thing of this kind the event is about, e.g. named(e, 'job') → "July run". */
function named(e: BrandActivityEvent, kind: string): string {
  const key = Object.keys(e.names ?? {}).find((k) => k.startsWith(`${kind}:`));
  return key ? (e.names?.[key] ?? '') : '';
}

const person = (e: BrandActivityEvent) => named(e, 'account') || text(values(e.after).username) || text(values(e.before).username) || 'someone';
const job = (e: BrandActivityEvent) => named(e, 'job') || 'a print job';
const press = (e: BrandActivityEvent) => named(e, 'press') || text(values(e.after).name) || 'a press';
const label = (e: BrandActivityEvent) => named(e, 'pattern') || 'a label';
const offer = (e: BrandActivityEvent) => `“${named(e, 'offer') || text(values(e.after).headline) || text(values(e.before).headline) || 'an offer'}”`;
const covers = (e: BrandActivityEvent) => text(values(e.after).covers) || 'some labels';
const REVIEW: Record<string, string> = { new: 'New', investigating: 'Investigating', closed: 'Closed' };
const SCREEN: Record<string, string> = { off: 'switched off', demo: 'for the test scanner only', live: 'live' };
const granted = (v: unknown) => (Array.isArray(v) && v.length ? v.map((p) => PERMISSION_SHORT[String(p)] ?? String(p)).join(', ') : 'nothing');

function teamChange(e: BrandActivityEvent): string {
  const after = values(e.after);
  if (after.password_reset) return `Reset the password of ${person(e)}`;
  const before = values(e.before);
  if (after.role && after.role !== before.role) return `Made ${person(e)} a ${(ROLE_LABELS[text(after.role)] ?? text(after.role)).toLowerCase()}`;
  if (after.permissions && JSON.stringify(after.permissions) !== JSON.stringify(before.permissions)) return `Changed the access of ${person(e)}: ${granted(before.permissions)} → ${granted(after.permissions)}`;
  return `Changed the details of ${person(e)}`;
}

function offerChange(e: BrandActivityEvent): string {
  const after = values(e.after);
  const before = values(e.before);
  if (after.active === false && before.active !== false) return `Paused the offer ${offer(e)}`;
  if (after.active === true && before.active === false) return `Switched on the offer ${offer(e)}`;
  return `Changed the offer ${offer(e)}`;
}

const SHARED: Record<string, string | Words> = {
  'auth.login': 'Signed in',
  'auth.login.failed': 'Failed sign-in attempt',
  'auth.login.suspended': 'Sign-in refused: the account is suspended',
  'auth.mfa.failed': 'Wrong authenticator code',
  'auth.mfa.enrolled': 'Linked an authenticator app',
  'auth.mfa.reset': (e) => `Platform admin reset the authenticator of ${person(e)}`,
  'godmode.view_brand': 'Platform admin opened this dashboard',
  'account.suspend': (e) => `Platform admin suspended ${person(e)}`,
  'account.reactivate': (e) => `Platform admin let ${person(e)} sign in again`,
  'account.password.reset': (e) => `Platform admin reset the password of ${person(e)}`,
  'account.delete': (e) => `Platform admin removed ${person(e)}`,
  'printjob.create': (e) => `Created the print job ${job(e)}`,
  'printjob.reassign': (e) => (values(e.after).vendor_id ? `Offered ${job(e)} to ${named(e, 'vendor') || 'another printing vendor'}` : `Took ${job(e)} back from the printing vendor`),
  'printjob.download': (e) => `Downloaded a print file of ${job(e)}`,
  'printjob.accept': (e) => `Accepted ${job(e)}`,
  'printjob.declare': (e) => {
    const a = values(e.after);
    const outcome = OUTCOME_LABELS[text(a.outcome) as Outcome];
    return `Declared ${typeof a.units === 'number' ? plural(a.units, 'label') : 'labels'} of ${job(e)}${outcome ? `: ${outcome.toLowerCase()}` : ''}`;
  },
  'printjob.close': (e) => `Closed ${job(e)}`,
  'printjob.placement': (e) => `Moved the code on ${job(e)}`,
  'printjob.sheet': (e) => `Changed the sheet of ${job(e)}`,
  'printjob.artwork_replaced': (e) => `Replaced the artwork of ${job(e)}`,
};

const BRAND: Record<string, string | Words> = {
  ...SHARED,
  'team.add': (e) => `Added ${person(e)} to the team`,
  'team.update': teamChange,
  'team.remove': (e) => `Removed ${person(e)} from the team`,
  'team.suspend': (e) => `Suspended ${person(e)}`,
  'team.reactivate': (e) => `Let ${person(e)} sign in again`,
  'vendor.create': (e) => `Added the printing vendor ${named(e, 'vendor') || text(values(e.after).name)}`,
  'engagement.create': (e) => `Started working with ${named(e, 'vendor') || 'a printing vendor'}`,
  'engagement.revoke': (e) => `Stopped working with ${named(e, 'vendor') || 'a printing vendor'}`,
  'brand.admin.add': (e) => `Platform admin added ${person(e)} as a brand admin`,
  'artwork.keep': (e) => `Took over the artwork of ${job(e)} for future jobs`,
  'label.create': (e) => `Made the label ${text(values(e.after).serials) || named(e, 'pattern')}`,
  'label.download': (e) => `Downloaded a print file of ${label(e)}`,
  'label.delete': (e) => `Deleted the label ${text(values(e.before).serials) || named(e, 'pattern')}`,
  'label.flag': (e) => `The scans of ${label(e)} look like copies, so it was flagged`,
  'label.block': (e) => `Blocked ${label(e)}`,
  'label.unblock': (e) => `Unblocked ${label(e)}`,
  'label.clear_flag': (e) => `Cleared the flag of ${label(e)}`,
  'alert.status': (e) => `Set the alert on ${label(e)} to ${REVIEW[text(values(e.after).status)] ?? text(values(e.after).status)}`,
  'report.status': (e) => `Set report ${named(e, 'report') || 'of a shopper'} to ${REVIEW[text(values(e.after).status)] ?? text(values(e.after).status)}`,
  'report.pass_on': (e) => `Platform admin passed on a shopper's report: ${named(e, 'report') || 'see Alerts & reports'}`,
  'offer.create': (e) => `Made the offer ${offer(e)}`,
  'offer.update': offerChange,
  'offer.delete': (e) => `Deleted the offer ${offer(e)}`,
  'recall.published': (e) => `Recalled ${covers(e)}`,
  'recall.closed': (e) => `Closed the recall of ${covers(e)}`,
  'recall.reopened': (e) => `Showed the recall of ${covers(e)} again`,
  'shopper_screen.remove': (e) => {
    const b = values(e.before);
    return `Removed the shopper screen of ${text(b.product) || 'a product'} (${text(b.covers) || 'every label'})`;
  },
  'shopper_screen.save': (e) => {
    const a = values(e.after);
    return `Saved the shopper screen of ${text(a.product) || 'a product'} (${text(a.covers) || 'every label'}): ${SCREEN[text(a.state)] ?? text(a.state)}`;
  },
};

const VENDOR: Record<string, string | Words> = {
  ...SHARED,
  'printjob.create': (e) => `${named(e, 'brand') || 'A brand'} offered you ${job(e)}`,
  'printjob.reassign': (e) => `${named(e, 'brand') || 'The brand'} changed who prints ${job(e)}`,
  'vendor.team.add': (e) => `Added ${person(e)} to the team`,
  'vendor.team.remove': (e) => `Removed ${person(e)} from the team`,
  'vendor.team.suspend': (e) => `Suspended ${person(e)}`,
  'vendor.team.reactivate': (e) => `Let ${person(e)} sign in again`,
  'vendor.team.password_reset': (e) => `Reset the password of ${person(e)}`,
  'vendor.admin.add': (e) => `Platform admin added ${person(e)} as a vendor admin`,
  'vendor.create': (e) => `${named(e, 'brand') || 'Platform admin'} opened your account`,
  'engagement.create': (e) => `${named(e, 'brand') || 'A brand'} started working with you`,
  'engagement.revoke': (e) => `${named(e, 'brand') || 'A brand'} stopped working with you`,
  'press.register': (e) => `Added the press ${press(e)}`,
  'press.approved': (e) => `Platform admin approved ${press(e)}`,
  'press.rejected': (e) => `Platform admin did not approve ${press(e)}`,
  'press.resubmit': (e) => `Sent ${press(e)} for approval again`,
  'press.correct': (e) => `Corrected the details of ${press(e)}`,
};

function orgChange(what: string): Words {
  return (e) => {
    const after = values(e.after);
    const name = named(e, what) || `a ${what}`;
    if (after.status === 'suspended') return `Suspended ${name}`;
    if (after.status === 'active') return `Switched ${name} back on`;
    if (after.name) return `Renamed ${text(values(e.before).name) || `the ${what}`} to ${text(after.name)}`;
    return `Changed ${name}`;
  };
}

// What the platform's own staff read: the same words, without saying "Platform admin" on every line.
const PLATFORM: Record<string, string | Words> = {
  ...VENDOR,
  ...BRAND,
  'godmode.view_brand': (e) => `Opened the dashboard of ${named(e, 'brand') || 'a brand'}`,
  'brand.create': (e) => `Created the brand ${named(e, 'brand') || text(values(e.after).name)}`,
  'vendor.create': (e) => `Added the printing vendor ${named(e, 'vendor') || text(values(e.after).name)}`,
  'brand.update': orgChange('brand'),
  'vendor.update': orgChange('vendor'),
  'audit.export': 'Downloaded the activity log',
};

export function platformText(e: AuditEvent): string {
  const event: BrandActivityEvent = { ...e, actor: e.actor?.username ?? null, role: e.actor?.role ?? null };
  const known = PLATFORM[e.action];
  const line = !known ? e.action.replace(/[._]+/g, ' ') : typeof known === 'string' ? known : known(event);
  return line.replace(/^Platform admin /, '').replace(/^./, (c) => c.toUpperCase());
}

/** What an entry is about, by name: "Nila Foods · July run". */
export function platformTarget(e: AuditEvent): string {
  return [...new Set(Object.values(e.names ?? {}))].join(' · ') || text(values(e.after).username) || text(values(e.before).username) || (e.target ?? '—');
}

/** One line of the log as a sentence. An action this page doesn't know yet still reads as words. */
export function activityText(e: BrandActivityEvent, reader: Reader): string {
  const known = (reader === 'brand' ? BRAND : VENDOR)[e.action];
  if (!known) return e.action.replace(/[._]+/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return typeof known === 'string' ? known : known(e);
}

const FIELDS: Record<string, string> = {
  quantity: 'Labels',
  serials: 'Serials',
  file: 'File',
  from: 'First serial',
  to: 'Last serial',
  units: 'Labels',
  reason: 'Reason',
  reference: 'Reference',
  note: 'Note',
  filename: 'File',
  x_mm: 'From the left (mm)',
  y_mm: 'From the top (mm)',
  labels_per_sheet: 'Labels per sheet',
  printed_ok: 'Printed OK',
  rejected: 'Rejected',
  voided: 'Voided',
  unused_returned: 'Unused, returned',
  unaccounted: 'Unaccounted',
  username: 'Username',
  role: 'Role',
  permissions: 'Can',
  headline: 'Headline',
  message: 'Message',
  coupon_code: 'Coupon code',
  cta_url: 'Button link',
  starts_on: 'First day',
  ends_on: 'Last day',
  product_names: 'Products',
  name: 'Name',
  technology: 'Technology',
  dpi: 'Resolution (dpi)',
  substrate: 'Prints on',
  notes: 'Notes',
  severity: 'How serious',
  reasons: 'Why',
};
const SEVERITY: Record<string, string> = { safety: 'Safety recall', quality: 'Quality notice', withdrawal: 'Withdrawn from sale' };

function shown(key: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  if (key === 'role') return ROLE_LABELS[String(value)] ?? String(value);
  if (key === 'permissions') return granted(value);
  if (key === 'severity') return SEVERITY[String(value)] ?? String(value);
  if (key === 'serials') return String(value).replace('..', ' to ');
  if (key === 'file' && typeof value === 'number') return String(value + 1);
  if (key === 'starts_on' || key === 'ends_on') return formatDate(String(value));
  if (key === 'product_names' && Array.isArray(value) && value.length === 0) return 'All products';
  return Array.isArray(value) ? value.join(', ') : String(value).replace(/_/g, ' ');
}

/** What else is worth knowing about the event: "Serials: AC0001 to AC0050". Only fields a person understands. */
export function activityDetails(e: BrandActivityEvent): { label: string; value: string }[] {
  const before = values(e.before);
  const after = values(e.after);
  return Object.keys({ ...before, ...after })
    .filter((key) => FIELDS[key])
    .map((key) => ({
      label: FIELDS[key] ?? key,
      value: key in before && key in after && shown(key, before[key]) !== shown(key, after[key]) ? `${shown(key, before[key])} → ${shown(key, after[key])}` : shown(key, key in after ? after[key] : before[key]),
    }))
    .filter((line) => line.value !== '—' && line.value !== '0');
}
