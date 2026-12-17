import { normalizeCode } from '../lib/code';
import { todayIso } from '../lib/format';
import { createStore } from '../lib/storage';
import type {
  JourneyEvent,
  LocationReading,
  OfferEvent,
  Product,
  ReportInput,
  ScanRecord,
  VerificationResult,
  WarrantyInput,
} from '../lib/types';
import { CODES, DEMO_CODES, DEMO_OFFER, FAILING_CODES, JOURNEYS, PRODUCTS } from './fixtures';

/** Every data call the screens make (spec §6). Swap the implementation, not the screens. */
export interface VerificationService {
  /** 'code': labels carry a code to scan or type (mock). 'photo': the engine checks a photo of the printed SecureCode. */
  readonly mode: 'code' | 'photo';
  verifyCode(code: string): Promise<VerificationResult>;
  verifyImage(photo: Blob, location?: LocationReading): Promise<VerificationResult>;
  /** Best-effort count of an offer being seen, clicked or its code copied. */
  trackOffer(offerId: string, event: OfferEvent): Promise<void>;
  getProduct(id: string): Promise<Product>;
  getJourney(id: string): Promise<JourneyEvent[]>;
  getHistory(): Promise<ScanRecord[]>;
  submitReport(input: ReportInput): Promise<{ ref: string }>;
  registerWarranty(input: WarrantyInput): Promise<{ ok: true }>;
}

export interface HistoryStore {
  read(): ScanRecord[];
  write(records: ScanRecord[]): void;
}

interface MockServiceOptions {
  /** Latency for verifyCode (spec §6: ~800ms). Other calls wait at most 250ms. */
  delayMs?: number;
  /** Scan history storage; defaults to localStorage so it survives a reload. */
  history?: HistoryStore;
  now?: () => Date;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createMockVerificationService({
  delayMs = 800,
  history = createStore<ScanRecord[]>('truescan.history', []),
  now = () => new Date(),
}: MockServiceOptions = {}): VerificationService {
  let nextReportRef = 88213;
  let nextScanId = 1;
  const quickMs = Math.min(delayMs, 250);

  function respond<T>(ms: number, produce: () => T): Promise<T> {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        try {
          resolve(produce());
        } catch (error) {
          reject(error);
        }
      }, ms);
    });
  }

  function findProduct(id: string): Product {
    const product = PRODUCTS[id];
    if (!product) throw new Error('Product not found');
    return product;
  }

  const service: VerificationService = {
    mode: 'code',

    verifyCode(rawCode) {
      return respond(delayMs, () => {
        const code = normalizeCode(rawCode);
        if (FAILING_CODES.has(code)) {
          throw new Error("Couldn't reach the manufacturer registry. Check your connection and try again.");
        }
        const record = CODES[code];
        const product = record ? PRODUCTS[record.productId] : undefined;
        const result: VerificationResult =
          record && product
            ? {
                code,
                verdict: record.verdict,
                state: record.verdict === 'registered' ? 'registered' : 'not_confirmed',
                firstScan: record.firstScan,
                scanCount: record.scanCount,
                lastLocation: record.lastLocation,
                flags: [...record.flags],
                product,
                offer: record.verdict === 'registered' ? DEMO_OFFER : undefined,
              }
            : {
                code,
                verdict: 'not_found',
                state: 'not_registered',
                firstScan: false,
                scanCount: 0,
                flags: ['No matching record in the manufacturer registry'],
              };

        // Spec §4: every scan, whatever the result, is written to history.
        const scannedAt = now();
        const entry: ScanRecord = {
          id: `scan-${scannedAt.getTime()}-${nextScanId++}`,
          code,
          productName: product?.name ?? 'Unknown product',
          scannedAt: scannedAt.toISOString(),
          verdict: result.verdict,
        };
        history.write([entry, ...history.read()]);
        return result;
      });
    },

    // Mock-only: any photo checks as the registered demo label.
    verifyImage() {
      return service.verifyCode('TS-4XK9-2210-QW');
    },

    trackOffer() {
      return Promise.resolve();
    },

    getProduct(id) {
      return respond(quickMs, () => findProduct(id));
    },

    getJourney(id) {
      return respond(quickMs, () => {
        findProduct(id);
        return [...(JOURNEYS[id] ?? [])];
      });
    },

    getHistory() {
      return respond(quickMs, () => [...history.read()]);
    },

    submitReport(input) {
      return respond(quickMs, () => {
        if (!input.issueType.trim()) throw new Error('Choose what is wrong with the product.');
        return { ref: `TS-RP-${nextReportRef++}` };
      });
    },

    registerWarranty(input) {
      return respond(quickMs, () => {
        findProduct(input.productId);
        if (!input.name.trim()) throw new Error('Enter your full name.');
        if (!EMAIL.test(input.email.trim())) throw new Error('Enter a valid email address.');
        if (!ISO_DATE.test(input.purchaseDate)) throw new Error('Enter the purchase date.');
        if (input.purchaseDate > todayIso(now())) throw new Error("The purchase date can't be in the future.");
        return { ok: true as const };
      });
    },
  };
  return service;
}

export const verificationService = createMockVerificationService();

/** Mock-only: seeded codes for trying each verify branch. Remove with the mock. */
export const demoCodes = DEMO_CODES;
