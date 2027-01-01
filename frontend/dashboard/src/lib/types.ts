// Shapes returned by the TrueScan engine (auth.py, brand_api.py, godmode_api.py, print_api.py).
// Datetimes are naive UTC ISO strings; dates are YYYY-MM-DD.

export type Role = 'godmode' | 'brand_admin' | 'brand_member' | 'vendor_admin' | 'vendor_operator';
export type VendorRole = 'vendor_admin' | 'vendor_operator';
export type Permission = 'labels' | 'scans' | 'warranties' | 'offers';
export const PERMISSIONS: Permission[] = ['labels', 'scans', 'warranties', 'offers'];

export interface Account {
  id: number | string;
  username: string;
  role: Role;
  brand_id: number | null;
  vendor_id?: number | null;
  vendor_name?: string | null;
  permissions: Permission[];
  /** Fine-grained keys the server granted (vendor roles use these: job:download, job:declare…). */
  permissions_granted?: string[];
  name?: string | null;
  company?: string | null;
  must_change_password?: boolean;
  created_at?: string;
  brand_name?: string | null;
  mfa_required?: boolean;
  mfa_enrolled?: boolean;
}

export interface SignedIn {
  token: string;
  account: Account;
}

/** Right password, but this role also needs a code from the authenticator app. */
export interface MfaChallenge {
  mfa_required: true;
  mfa_token: string;
}

export type LoginResponse = SignedIn | MfaChallenge;

export function isChallenge(result: LoginResponse): result is MfaChallenge {
  return (result as MfaChallenge).mfa_required === true;
}

export interface MfaEnrolment {
  secret: string;
  otpauth_uri: string;
  /** The same link as a QR: one string per row, 1 for a dark square. */
  qr?: string[];
}

export type OrgStatus = 'active' | 'suspended';

export interface BrandSummary {
  id: number;
  name: string;
  sample: boolean;
  created_at: string;
  status?: OrgStatus;
  labels: number;
  scans_30d: number;
  /** Active admins only: a suspended admin does not count. */
  admins: number;
  members: number;
  vendors: number;
}

/** An account as Godmode's tools see it. */
export interface ToolAccount {
  id: number;
  username: string;
  name: string | null;
  role: Exclude<Role, 'godmode'>;
  permissions: Permission[];
  status?: OrgStatus;
  mfa_enrolled: boolean;
  must_change_password?: boolean;
  created_at: string;
  /** Their brand or vendor: when that is suspended they can't sign in either. */
  org_status?: OrgStatus;
  org_name?: string | null;
}

export interface PlatformAccount extends ToolAccount {
  company: string | null;
  brand_id: number | null;
  brand: string | null;
  vendor_id: number | null;
  vendor: string | null;
}

/** One row of a print job, as Godmode sees it across brands. */
export interface GodmodeJob {
  id: number;
  name: string;
  brand_id: number;
  brand_name: string | null;
  vendor_id: number | null;
  vendor_name: string | null;
  status: JobStatus;
  legacy: boolean;
  quantity: number;
  counts: JobCounts | null;
  needs_attention: boolean;
  overdue: boolean;
  due_on: string | null;
  created_at: string;
}

export interface ScanDay {
  date: string;
  genuine: number;
  not_verified: number;
}

export interface BrandRecord {
  brand: { id: number; name: string; status: OrgStatus; sample: boolean; created_at: string };
  stats: { labels: number; scans_30d: number; genuine_30d: number; qr_checks_30d?: number; open_reports: number; jobs_open: number };
  series: ScanDay[];
  team: ToolAccount[];
  vendors: { vendor_id: number; vendor_name: string | null; status: string; since: string; jobs: number }[];
  jobs: GodmodeJob[];
}

export interface VendorRecord {
  vendor: { id: number; name: string; status: OrgStatus; created_at: string; added_by_brand_name?: string | null };
  stats: { presses: number; presses_pending: number; brands: number; jobs: number; jobs_open: number };
  team: ToolAccount[];
  presses: Press[];
  brands: { brand_id: number; brand_name: string | null; status: string; since: string }[];
  jobs: GodmodeJob[];
}

export interface AttentionItem {
  key: string;
  tone: 'warn' | 'bad';
  title: string;
  detail: string;
  to: string;
}

export interface GodmodeOverview {
  totals: { brands: number; vendors: number; labels: number; scans_30d: number; qr_checks_30d?: number; people: number; brands_suspended: number; vendors_suspended: number };
  series: ScanDay[];
  attention: AttentionItem[];
  /** Worth knowing, nothing to do. */
  notes?: AttentionItem[];
  latest?: AuditEvent[];
  pending_presses: number;
}

export interface VerdictTally {
  total: number;
  counterfeit: number;
  suspicious: number;
}

export interface Signals {
  flagged: (Alert & { brand_id: number; brand_name: string })[];
  /** brand_id null: scans of codes that belong to no brand. */
  by_brand: { brand_id: number | null; brand_name: string | null; d7: VerdictTally; d30: VerdictTally }[];
  unaccounted: GodmodeJob[];
}

export interface SecurityGroup {
  count: number;
  recent: { seq: number; at: string; who: string | null; ip: string | null }[];
}

export interface SecuritySummary {
  failed: SecurityGroup;
  blocked: SecurityGroup;
  suspended: SecurityGroup;
}

export interface SystemCheck {
  key: string;
  label: string;
  ok: boolean;
  detail: string;
  fix: string | null;
}

export interface SystemInfo {
  db: { ok: boolean; kind: string; error: string | null };
  queue: Record<string, number>;
  engine_version: string;
  audit: { last_seq: number; last_at: string | null; anchor_age_minutes: number | null };
  checks: SystemCheck[];
}

export type Verdict = 'AUTHENTIC' | 'SUSPICIOUS' | 'COUNTERFEIT' | string;

export interface Alert {
  pattern_id: number;
  serial: string | null;
  product: string;
  batch_no?: string | null;
  scans: number;
  failed: number;
  spread_km: number | null;
  first_seen: string;
  last_seen: string;
  severity: 'high' | 'medium';
  reasons: string[];
  status: ReviewStatus;
  /** What shoppers are told about the label: flagged = still registered, with a copies warning; blocked = withdrawn. */
  label_status?: LabelStatus;
  /** A live recall covers the label. */
  recalled?: boolean;
  /** When it was last closed, if scans failed again after that and it is "new" once more. */
  closed_before?: string | null;
}

/** withdrawn = taken out at printing or by the platform; not_active = not declared printed yet. Neither can be blocked. */
export type LabelStatus = 'active' | 'flagged' | 'blocked' | 'withdrawn' | 'not_active';
export type LabelAction = 'block' | 'unblock' | 'clear_flag';

export type ReviewStatus = 'new' | 'investigating' | 'closed';

export interface Overview {
  brand: { id: number; name: string | null; sample: boolean };
  days: number;
  kpis: {
    scans: number;
    genuine: number;
    not_verified: number;
    /** The three kinds of "not matched"; together they are not_verified. */
    copy_suspected?: number;
    suspicious: number;
    counterfeit: number;
    labels_scanned: number;
    /** Scans in the period that carry no position (the shopper said no, or the phone gave none). */
    scans_without_location?: number;
    open_reports: number;
    new_warranties: number;
  };
  series: { date: string; genuine: number; not_verified: number }[];
  points: MapPoint[];
  attention: Alert[];
  /** How many need attention in all; `attention` holds the first few. */
  attention_total?: number;
}

export interface MapPoint {
  lat: number;
  lng: number;
  accuracy_m?: number | null;
  genuine: boolean;
  serial?: string | null;
  created_at?: string;
}

export interface ScanLocation {
  lat: number;
  lng: number;
  accuracy_m: number | null;
}

export interface ScanRow {
  id: number;
  created_at: string;
  pattern_id: number | null;
  serial: string | null;
  product: string | null;
  batch_no?: string | null;
  verdict: Verdict | null;
  confidence: number | null;
  location: ScanLocation | null;
  location_status: string;
  /** Why the scan wasn't confirmed (server reason code); absent on older scans and on matches. */
  reason?: string | null;
  /** Which photo of the shopper's scan gave the answer (1 = first photo). */
  session_try?: number | null;
}

/** Someone opened the printed QR address. Not a camera scan, so it has no verdict. */
export interface QrCheckRow {
  id: number;
  created_at: string;
  state: 'registered' | 'withdrawn' | 'flagged';
  serial: string | null;
  product: string | null;
  location: ScanLocation | null;
  location_status: string;
}

export interface ScanDetail extends ScanRow {
  scores: Record<'moire' | 'color' | 'correlation' | 'gradient', number | null>;
  photo_url: string | null;
  retake_requested: boolean;
  /** How each cell of the two colour grids read, top grid first, 192 characters:
   *  "." right, ":" right but only just, "x" another colour, "?" unread. Null when there is no such read. */
  cells?: string | null;
  /** How this label stands for shoppers right now. Null when the scan found no label. */
  label_status?: LabelStatus | null;
  /** A live recall covers the label. */
  recalled?: boolean;
}

export interface Report {
  id: number;
  ref: string | null;
  code: string | null;
  /** In the shopper's own words, asked when the code was not known. */
  product: string | null;
  issue_type: string | null;
  store: string | null;
  notes: string | null;
  /** How many photos came with it. */
  photos: number;
  status: ReviewStatus;
  created_at: string;
}

export interface ProductGroup {
  name: string;
  brand: string | null;
  batches: string[];
  labels: number;
  scans: number;
  genuine: number;
  genuine_rate: number | null;
  expiry_date: string | null;
}

/** What the offers and the shopper screen may know about a product: enough to choose it. */
export interface ProductName {
  name: string;
  batches: string[];
}

export interface LabelRow {
  id: number;
  serial: string | null;
  product: string;
  batch_no: string | null;
  created_at: string;
  label_status?: LabelStatus;
  /** A live recall covers the label. */
  recalled?: boolean;
  scans: number;
  last_scan: string | null;
}

export interface ProductDetails {
  name: string;
  brand: string;
  volume?: string | null;
  batch_no: string;
  mfg_date: string;
  expiry_date: string;
  mrp?: string | null;
  origin: string;
  description: string;
  fssai_license?: string | null;
}

export interface Warranty {
  id: number;
  name: string | null;
  email: string | null;
  purchase_date: string | null;
  created_at: string;
  serial: string | null;
  product: string;
}

export interface TeamMember {
  id: number;
  username: string;
  name: string | null;
  company: string | null;
  role: 'brand_admin' | 'brand_member';
  permissions: Permission[];
  must_change_password: boolean | null;
  /** Missing on older servers: treat as active. */
  status?: OrgStatus;
  mfa_enrolled?: boolean;
  created_at: string;
}

/** One line of the brand's own activity feed (no network addresses or hash internals). */
export interface BrandActivityEvent {
  seq: number;
  at: string;
  actor: string | null;
  /** The person's own name, when the account has one. */
  actor_name?: string | null;
  role: string | null;
  action: string;
  target: string | null;
  /** What the target is called, by its part: {"job:12": "July run", "account:8": "Lata"}. */
  names?: Record<string, string>;
  before?: unknown;
  after?: unknown;
}

export interface BrandActivity {
  events: BrandActivityEvent[];
  next_before: number | null;
}

export interface Offer {
  id: number;
  brand_id: number;
  headline: string;
  message: string | null;
  coupon_code: string | null;
  cta_url: string | null;
  starts_on: string;
  ends_on: string;
  product_names: string[];
  active: boolean;
  views: number;
  clicks: number;
  copies: number;
  created_at: string;
  updated_at: string;
}

export type PatternSize = 7.5 | 15;
export type Rotation = 0 | 90 | 180 | 270;

/** The seal band: does this pack look opened. Optional — artwork without one is unchanged. */
export interface SeamBand {
  x_mm: number;
  y_mm: number;
  width_mm: number;
  height_mm: number;
}

/** The scannable QR on the label. Smallest size that scans reliably on a pack is 12 mm. */
export type QrSide = 'left' | 'right' | 'above' | 'below';

export interface QrSpec {
  x_mm: number;
  y_mm: number;
  size_mm: number;
  /** Set when the QR is joined to the SecureCode as one mark: the server then works out the three numbers.
   *  'corner' is the small QR between a colour label's two grids; it always opens the scanner. */
  joined?: QrSide | 'corner' | null;
  /** What the QR opens: 'common' the scanner, the same QR on every label; 'label' this label's own page. */
  link?: QrLink;
}

export type QrLink = 'label' | 'common';

/** How a label's SecureCode is printed: red, green and blue grids, or two Data Matrix codes. */
export type LabelFormat = 'NH-C1' | 'classic';

export const MIN_QR_MM = 12;
/** A joined QR is as tall as the code block, but never larger than this (artwork.py). */
export const MAX_JOINED_QR_MM = 16;

export interface Placement {
  page: number;
  x_mm: number;
  y_mm: number;
  size_mm: PatternSize;
  rotation: Rotation;
  white_backing: boolean;
  seam?: SeamBand | null;
  qr?: QrSpec | null;
}

export interface ArtworkPage {
  width_mm: number;
  height_mm: number;
  trim_box: boolean;
  view_width_mm?: number;
  view_height_mm?: number;
  trim_left_mm?: number;
  trim_top_mm?: number;
}

export interface Sheet {
  enabled: boolean;
  paper: 'A4' | 'A3' | 'Letter';
  orientation: 'portrait' | 'landscape';
  margin_mm: number;
  gutter_mm: number;
  columns: number | null;
  rows: number | null;
  crop_marks: boolean;
}

export interface SheetLayout {
  paper_width_mm: number;
  paper_height_mm: number;
  label_width_mm: number;
  label_height_mm: number;
  scale: number;
  margin_mm: number;
  gutter_mm: number;
  columns: number;
  rows: number;
  max_columns: number;
  max_rows: number;
  per_sheet: number;
  crop_marks: boolean;
  problem: string | null;
}

export interface ArtworkConfig {
  id: number;
  brand_id: number;
  name: string;
  filename: string;
  artwork_url: string;
  pages: ArtworkPage[];
  placement: Placement;
  created_at: string;
  updated_at: string;
  updated_by: string;
  quiet_mm: number;
  footprint_mm: Record<string, { with_white_margin: number; without: number }>;
  sheet: Sheet;
  papers: Record<string, [number, number]>;
  layout: SheetLayout;
  /** Only on the artwork of one job: when it was last changed for that job. */
  art_changed_at?: string | null;
  /** Jobs made with this artwork that aren't finished. They print from their own copy of it. */
  open_jobs?: { id: number; name: string }[];
}

export interface PrintFile {
  index: number;
  from_serial: string;
  to_serial: string;
  units: number;
}

/** What one page of a job's print files is. */
export interface PrintFacts {
  width_mm: number;
  height_mm: number;
  /** Pages of the artwork: all of them print for every label. */
  pages: number;
  code_page: number;
  per_sheet: number;
  paper: string | null;
}

export interface DownloadEntry {
  file: number;
  from_serial: string;
  to_serial: string;
  account_id: number | string;
  username: string;
  at: string;
}

export type JobStatus = 'draft' | 'offered' | 'accepted' | 'in_progress' | 'closed';
export type Outcome = 'printed_ok' | 'rejected' | 'voided' | 'unused_returned';

/** Where every label of a job stands. assigned = the sum of the five outcomes plus pending. */
export interface JobCounts {
  assigned: number;
  printed_ok: number;
  rejected: number;
  voided: number;
  unused_returned: number;
  unaccounted: number;
  pending: number;
}

export interface Declaration {
  id: number;
  from_serial: string;
  to_serial: string;
  units: number;
  outcome: Outcome;
  reason: string | null;
  reference: string | null;
  by: string;
  at: string;
}

export interface PrintJob {
  id: number;
  brand_id: number;
  name: string;
  config_id: number;
  config_name: string;
  quantity: number;
  per_file: number;
  product: ProductDetails;
  vendor_id: number | null;
  vendor_name: string | null;
  press_id: number | null;
  press_name: string | null;
  /** Made before label accounting existed: no counts, can't be declared or closed. */
  legacy: boolean;
  due_on: string | null;
  status: JobStatus;
  created_at: string;
  created_by: string;
  files: PrintFile[];
  downloads: DownloadEntry[];
  declarations: Declaration[];
  counts: JobCounts | null;
  needs_attention?: boolean;
  reconciliation?: JobCounts;
  first_serial: string;
  last_serial: string;
  brand_name?: string | null;
  label_format?: LabelFormat;
  /** Only on a single job, not in lists. */
  prints?: PrintFacts | null;
  /** Set once the artwork, or the place of the code, was changed for this one job. */
  art_changed_at?: string | null;
  art_changed_by?: 'brand' | 'vendor';
  /** When that change was last taken over for the next jobs. */
  art_kept_at?: string | null;
  closed_at?: string | null;
  closed_by?: string | null;
  /** What the vendor confirmed when closing the job. */
  attestation?: { files_deleted: boolean; plates_destroyed: boolean; note: string | null } | null;
}

/** A product this brand has printed before, as listed when starting a new run. */
export interface RunProduct {
  name: string;
  jobs: number;
  last_batch: string | null;
  last_job_id: number;
}

/** What to prefill from the last run of a product. */
export interface RunDefaults {
  job_id?: number;
  job_name?: string;
  product: ProductDetails;
  config_id: number | null;
  config_name: string | null;
  serial_prefix: string;
  serial_digits: number;
  serial_start: number;
  per_file: number;
  quantity: number;
  vendor_id: number | null;
  vendor_name: string | null;
  shelf_days: number | null;
}

export interface RunDefaultsResponse {
  products: RunProduct[];
  defaults: RunDefaults | null;
  next_serial_start: number;
  /** True while the QR address is a test one (an IP or a free test name). Such labels must not be printed for sale. */
  qr_address_is_test?: boolean;
}

/** The answer of the dry-run check: every problem at once, each tied to its field. */
export interface JobCheckResult {
  ok: boolean;
  problems: { field: string; message: string }[];
  warnings: string[];
  next_serial_start: number;
}

/** A vendor's view of a job. `artwork` is only sent to roles that may adjust it. */
export interface VendorJobDetail extends PrintJob {
  artwork?: ArtworkConfig;
}

export interface Vendor {
  id: number;
  name: string;
  status: string;
  created_at: string;
  admins: number;
  operators: number;
  brands: number;
  presses: number;
  jobs: number;
  /** The brand that added it; empty when the platform's staff did. */
  added_by_brand_name?: string | null;
}

/** What comes back when a printing vendor is opened, by the platform's staff or by a brand. */
export interface NewVendor {
  vendor: { id: number; name: string };
  admin: { username: string };
}

export interface Engagement {
  id: number;
  brand_id: number;
  vendor_id: number;
  vendor_name: string | null;
  status: 'active' | 'revoked';
  created_at: string;
  jobs: number;
  jobs_open?: number;
  /** Presses this vendor has had approved: what a job can be printed on. */
  presses?: { name: string; technology: PressTechnology }[];
}

export type PressTechnology = 'offset' | 'flexo' | 'gravure' | 'digital_toner' | 'digital_inkjet' | 'other';
export type PressStatus = 'pending' | 'approved' | 'rejected';

export interface Press {
  id: number;
  vendor_id: number;
  vendor_name?: string | null;
  name: string;
  technology: PressTechnology;
  dpi: number | null;
  substrate: string | null;
  notes: string | null;
  status: PressStatus;
  created_at: string;
  decision_note?: string | null;
  previous_decision_note?: string | null;
  decided_at?: string | null;
  resubmitted_at?: string | null;
}

export interface VendorMember {
  id: number;
  username: string;
  name: string | null;
  role: VendorRole;
  must_change_password: boolean;
  status?: OrgStatus;
  mfa_enrolled?: boolean;
  created_at: string;
}

export interface AuditEvent {
  seq: number;
  at: string;
  action: string;
  target: string | null;
  actor: { id: number | string | null; username: string | null; role: string | null; brand_id: number | null; vendor_id: number | null };
  ip: string | null;
  hash: string;
  names?: Record<string, string>;
  before?: unknown;
  after?: unknown;
}

export interface AuditLog {
  events: AuditEvent[];
  chain: { ok: boolean; checked: number; broken_at?: number; why?: string };
  /** Pass as before_seq to read the next, older page; null on the last page. */
  next_before?: number | null;
}

export type RecallSeverity = 'safety' | 'quality' | 'withdrawal';
export type RecallAction = 'return_refund' | 'contact_replacement' | 'stop_dispose' | 'contact_brand' | 'none_needed';

export interface RecallScope {
  kind: 'batch' | 'serials' | 'product';
  product_name?: string | null;
  batch_no?: string | null;
  from_serial?: string | null;
  to_serial?: string | null;
}

export interface Recall {
  id: number;
  brand_id: number;
  severity: RecallSeverity;
  scope: RecallScope;
  scope_label: string;
  reason: string;
  action: RecallAction;
  contact_label: string | null;
  contact_url: string | null;
  notice_url: string | null;
  recalled_on: string;
  status: 'active' | 'closed';
  seen: number;
  created_at: string;
  created_by: string;
  closed_at: string | null;
  /** How many labels it covers. */
  labels?: number;
}

export interface RecallCoverage {
  labels: number;
  labels_scanned: number;
  shoppers_told: number;
}

export interface RecallEvent {
  id: number;
  recall_id: number;
  what: string;
  by: string | null;
  at: string;
}

export interface RelatedItem {
  name: string;
  url: string;
  image_url?: string | null;
}

export interface StorefrontScope {
  kind: 'product' | 'batch' | 'serials';
  batch_no?: string | null;
  from_serial?: string | null;
  to_serial?: string | null;
}

export interface Storefront {
  product_name: string;
  scope: StorefrontScope;
  scope_label: string;
  state: 'off' | 'demo' | 'live';
  show_video: boolean;
  show_carousel: boolean;
  show_store: boolean;
  show_related: boolean;
  video_url: string | null;
  video_id: string | null;
  store_url: string | null;
  store_label: string | null;
  images: { url: string; public_id: string }[];
  related: RelatedItem[];
}
