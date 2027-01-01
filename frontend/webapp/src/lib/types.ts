/** Shared types: truescan-spec.md §4 and §6. */

/** Which screen a result gets. `registered` is the only positive one, and it never means "genuine". */
export type Verdict = 'registered' | 'suspicious' | 'not_found';

/**
 * What the server says about a scan, and what the words on screen come from:
 * - registered: the code is on the brand's list, was declared printed, and the print matched.
 * - not_confirmed: the code is active but the print did not match closely enough.
 * - not_active: the code exists but the brand or printer has not confirmed it printed.
 * - withdrawn: the code was switched off.
 * - not_registered: no code like this exists.
 */
export type ResultState = 'registered' | 'not_confirmed' | 'not_active' | 'withdrawn' | 'not_registered';

export interface Product {
  id: string;
  name: string;
  brand: string;
  /** Image URLs; may be empty, in which case screens show a Placeholder. */
  images: string[];
  volume?: string;
  batchNo: string;
  /** ISO date, YYYY-MM-DD. */
  mfgDate: string;
  /** ISO date, YYYY-MM-DD. */
  expiryDate: string;
  mrp?: string;
  origin: string;
  description: string;
  sellers: string[];
  /** Not in spec §6: the FSSAI licence number captured when the code is generated. */
  fssaiLicense?: string;
}

export type OfferEvent = 'view' | 'click' | 'copy';

/** A brand promotion shown with a registered result. */
export interface Offer {
  id: string;
  brandName: string;
  headline: string;
  message?: string;
  couponCode?: string;
  /** https only. */
  ctaUrl?: string;
}

/** `declined`: the shopper said no. `timeout`: the phone gave no position in time. `unavailable`: no GPS at all. */
export type LocationStatus = 'shared' | 'declined' | 'unavailable' | 'timeout';

/** Where a scan happened, or why that isn't known. Asked on every scan. */
export interface LocationReading {
  status: LocationStatus;
  position?: { lat: number; lng: number; accuracyM: number };
}

/**
 * Why a scan ended the way it did, as the server decided it (backend scan_decision.py). It says what
 * was seen, never how close a score came. Absent on a registered result.
 */
export type ResultReason =
  | 'label_not_found'
  | 'no_clear_photo'
  | 'colours_missing'
  | 'colours_unreadable'
  | 'print_mismatch'
  | 'print_pale'
  | 'codes_differ'
  | 'not_issued'
  | 'withdrawn'
  | 'not_active';

/** Why the server asked for another photo (backend scan_decision.py). */
export type RetakeReason =
  | 'label_not_found'
  | 'photo_dark'
  | 'photo_glare'
  | 'photo_far'
  | 'photo_soft'
  | 'photo_video'
  | 'grids_unclear'
  | 'colours_missing'
  | 'colours_unreadable'
  | 'print_mismatch'
  | 'print_pale';

export interface VerificationResult {
  code: string;
  /** The history row this answer belongs to, so an old row opens its own answer and not a newer one. */
  scanId?: string;
  /** ISO timestamp of the check. Absent on answers saved by an older version of the app. */
  scannedAt?: string;
  verdict: Verdict;
  /** What the words on screen come from; `verdict` only picks the layout. */
  state: ResultState;
  /** The server's reason for a result that isn't registered, when it gave one. */
  reason?: ResultReason;
  firstScan: boolean;
  scanCount: number;
  /** The code has been checked unusually often. */
  manyChecks?: boolean;
  /** Other scans of this label looked like copies, so the brand's checks flagged it. */
  flagged?: boolean;
  lastLocation?: string;
  /** Human-readable reasons, shown on the alert screen. */
  flags: string[];
  /** Present for registered and suspicious, absent for not_found. */
  product?: Product;
  /** A brand promotion; only ever on registered results. */
  offer?: Offer;
  /** Colour-matrix labels only, and only on registered results: where the label's two grids meet. */
  shape?: ShapePoint[];
}

/** One crossing of a colour-matrix label's grids: column of the top grid, shared row, column of the right grid, depth 1-3. */
export type ShapePoint = [x: number, y: number, z: number, d: number];

export interface JourneyEvent {
  /** ISO date or date-time. */
  date: string;
  title: string;
  location: string;
  done: boolean;
}

export interface ScanRecord {
  id: string;
  /** Not in spec §6: lets a history item reopen its result. */
  code: string;
  productName: string;
  /** ISO timestamp. */
  scannedAt: string;
  verdict: Verdict;
  /** ISO date. Whether the pack has expired is worked out when the list is shown, not when it was scanned. */
  expiryDate?: string;
  /** The brand's recall was on the answer page when it was last opened. */
  recalled?: boolean;
}

export interface ReportInput {
  code?: string;
  /** Product and brand in the shopper's own words, asked when the code names no product. */
  product?: string;
  issueType: string;
  store?: string;
  notes?: string;
  photos?: File[];
}

export interface ReportReceipt {
  ref: string;
  /** How many of the added photos arrived. */
  photosKept: number;
  /** Whether the server found the brand it belongs to. Missing from an older server. */
  toBrand?: boolean;
}

export interface WarrantyInput {
  productId: string;
  name: string;
  email: string;
  /** ISO date, YYYY-MM-DD. */
  purchaseDate: string;
}

export type VerifyState =
  | { status: 'idle' }
  | { status: 'verifying'; code: string }
  | { status: 'done'; result: VerificationResult }
  | { status: 'error'; message: string; code?: string; retake?: boolean };
