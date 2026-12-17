import type { JourneyEvent, Offer, Product, Verdict } from '../lib/types';

// Mock registry for the mock-first build (spec §6). Everything is keyed by code
// or product id, so verifyCode is deterministic on its input.

export interface CodeRecord {
  verdict: Exclude<Verdict, 'not_found'>;
  productId: string;
  firstScan: boolean;
  scanCount: number;
  lastLocation?: string;
  flags: string[];
}

const DEMO_DESCRIPTION =
  'Demo product from the TrueScan wireframe. Real details will come from the manufacturer registry.';

export const PRODUCTS: Record<string, Product> = {
  'aurora-vitamin-c-serum': {
    id: 'aurora-vitamin-c-serum',
    name: 'Aurora Vitamin C Serum',
    brand: 'Glowsphere Labs',
    images: [],
    volume: '30 ml',
    batchNo: 'B-2024-0917',
    mfgDate: '2024-09-17',
    expiryDate: '2028-09-30',
    mrp: '₹1,299',
    origin: 'Pune, IN',
    description: DEMO_DESCRIPTION,
    sellers: ['Glowsphere Labs online store', 'Authorised store, Indore'],
  },
  'sunveil-spf-50': {
    id: 'sunveil-spf-50',
    name: 'Sunveil SPF 50',
    brand: 'Glowsphere Labs',
    images: [],
    volume: '50 ml',
    batchNo: 'B-2025-0302',
    mfgDate: '2025-03-02',
    expiryDate: '2027-02-28',
    mrp: '₹899',
    origin: 'Pune, IN',
    description: DEMO_DESCRIPTION,
    sellers: ['Glowsphere Labs online store'],
  },
  'halo-face-cream': {
    id: 'halo-face-cream',
    name: 'Halo Face Cream',
    brand: 'Glowsphere Labs',
    images: [],
    volume: '50 g',
    batchNo: 'B-2025-0611',
    mfgDate: '2025-06-11',
    expiryDate: '2027-05-31',
    mrp: '₹749',
    origin: 'Pune, IN',
    description: DEMO_DESCRIPTION,
    sellers: ['Glowsphere Labs online store', 'Authorised store, Indore'],
  },
};

export const CODES: Record<string, CodeRecord> = {
  'TS-4XK9-2210-QW': { verdict: 'registered', productId: 'aurora-vitamin-c-serum', firstScan: true, scanCount: 1, flags: [] },
  'TS-2MB6-5530-HX': {
    verdict: 'registered',
    productId: 'sunveil-spf-50',
    firstScan: false,
    scanCount: 2,
    lastLocation: 'Indore, IN',
    flags: [],
  },
  'TS-7QH2-8841-ZP': {
    verdict: 'suspicious',
    productId: 'halo-face-cream',
    firstScan: false,
    scanCount: 142,
    lastLocation: 'Different region',
    flags: ['Code already used', 'Scanned in a different region'],
  },
};

/** Mock-only: the offer shown with registered demo results. */
export const DEMO_OFFER: Offer = {
  id: 'demo-offer',
  brandName: 'Glowsphere Labs',
  headline: '10% off your next order',
  message: 'Thanks for checking your pack. Use this code at checkout.',
  couponCode: 'THANKS10',
};

/** Codes that make the mock service fail, to demo the error state. */
export const FAILING_CODES = new Set(['TS-ERR0-0000-00']);

export const DEMO_CODES: Array<{ code: string; label: string }> = [
  { code: 'TS-4XK9-2210-QW', label: 'Registered, first check' },
  { code: 'TS-2MB6-5530-HX', label: 'Registered, checked before' },
  { code: 'TS-7QH2-8841-ZP', label: 'Not confirmed' },
  { code: 'TS-0000-0000-00', label: 'Not found' },
  { code: 'TS-ERR0-0000-00', label: 'Network error' },
];

export const JOURNEYS: Record<string, JourneyEvent[]> = {
  'aurora-vitamin-c-serum': [
    { date: '2024-09-17T08:12', title: 'Manufactured', location: 'Glowsphere Labs, Pune', done: true },
    { date: '2024-09-21', title: 'Quality passed & sealed', location: 'Batch B-2024-0917', done: true },
    { date: '2024-10-02', title: 'Shipped to distributor', location: 'West-zone warehouse', done: true },
    { date: '2024-10-18', title: 'Delivered to retailer', location: 'Authorised store, Indore', done: true },
  ],
  'sunveil-spf-50': [
    { date: '2025-03-02T10:30', title: 'Manufactured', location: 'Glowsphere Labs, Pune', done: true },
    { date: '2025-03-05', title: 'Quality passed & sealed', location: 'Batch B-2025-0302', done: true },
    { date: '2025-03-20', title: 'Shipped to distributor', location: 'Central-zone warehouse', done: true },
  ],
  'halo-face-cream': [
    { date: '2025-06-11T09:05', title: 'Manufactured', location: 'Glowsphere Labs, Pune', done: true },
    { date: '2025-06-14', title: 'Quality passed & sealed', location: 'Batch B-2025-0611', done: true },
  ],
};
