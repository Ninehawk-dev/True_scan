// Shapes returned by the TrueScan engine (auth.py, brand_api.py, godmode_api.py, print_api.py).
// Datetimes are naive UTC ISO strings; dates are YYYY-MM-DD.

export type Role = 'godmode' | 'brand_admin' | 'brand_member' | 'partner';
export type Permission = 'labels' | 'scans' | 'warranties' | 'offers';
export const PERMISSIONS: Permission[] = ['labels', 'scans', 'warranties', 'offers'];

export interface Account {
  id: number | string;
  username: string;
  role: Role;
  brand_id: number | null;
  permissions: Permission[];
  name?: string | null;
  company?: string | null;
  must_change_password?: boolean;
  created_at?: string;
  brand_name?: string | null;
}

export interface LoginResponse {
  token: string;
  account: Account;
}

export interface BrandSummary {
  id: number;
  name: string;
  sample: boolean;
  created_at: string;
  labels: number;
  scans_30d: number;
  admins: number;
  members: number;
  partners: number;
}

export interface PlatformAccount {
  id: number;
  username: string;
  name: string | null;
  company: string | null;
  role: Exclude<Role, 'godmode'>;
  brand_id: number | null;
  brand: string | null;
  permissions: Permission[];
  created_at: string;
}

export type Verdict = 'AUTHENTIC' | 'SUSPICIOUS' | 'COUNTERFEIT' | string;

export interface Alert {
  pattern_id: number;
  serial: string | null;
  product: string;
  scans: number;
  failed: number;
  spread_km: number | null;
  first_seen: string;
  last_seen: string;
  severity: 'high' | 'medium';
  reasons: string[];
  status: ReviewStatus;
}

export type ReviewStatus = 'new' | 'investigating' | 'closed';

export interface Overview {
  brand: { id: number; name: string | null; sample: boolean };
  days: number;
  kpis: {
    scans: number;
    genuine: number;
    not_verified: number;
    suspicious: number;
    counterfeit: number;
    labels_scanned: number;
    open_reports: number;
    new_warranties: number;
  };
  series: { date: string; genuine: number; not_verified: number }[];
  points: MapPoint[];
  attention: Alert[];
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
  verdict: Verdict | null;
  confidence: number | null;
  location: ScanLocation | null;
  location_status: string;
}

export interface ScanDetail extends ScanRow {
  scores: Record<'moire' | 'color' | 'correlation' | 'gradient', number | null>;
  photo_url: string | null;
  retake_requested: boolean;
}

export interface Report {
  id: number;
  ref: string | null;
  code: string | null;
  issue_type: string | null;
  store: string | null;
  notes: string | null;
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

export interface LabelRow {
  id: number;
  serial: string | null;
  product: string;
  batch_no: string | null;
  created_at: string;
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
  role: Exclude<Role, 'godmode'>;
  permissions: Permission[];
  must_change_password: boolean | null;
  created_at: string;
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

export interface Placement {
  page: number;
  x_mm: number;
  y_mm: number;
  size_mm: PatternSize;
  rotation: Rotation;
  white_backing: boolean;
  seam?: SeamBand | null;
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
}

export interface PrintFile {
  index: number;
  from_serial: string;
  to_serial: string;
  units: number;
}

export interface DownloadEntry {
  file: number;
  from_serial: string;
  to_serial: string;
  account_id: number | string;
  username: string;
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
  partner_account_id: number | null;
  partner_name: string | null;
  due_on: string | null;
  status: string;
  created_at: string;
  created_by: string;
  files: PrintFile[];
  downloads: DownloadEntry[];
  first_serial: string;
  last_serial: string;
  brand_name?: string | null;
}

export interface PartnerJobDetail extends PrintJob {
  artwork: ArtworkConfig;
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
