import { describe, expect, it } from 'vitest';
import { memoryHistory } from '../test/memoryHistory';
import { createMockVerificationService } from './verificationService';

const NOW = new Date('2026-09-13T09:41:00');

function makeService() {
  const history = memoryHistory();
  return { service: createMockVerificationService({ delayMs: 0, history, now: () => NOW }), history };
}

describe('mock verification service', () => {
  it('returns a registered first scan with its product', async () => {
    const { service } = makeService();
    const result = await service.verifyCode('TS-4XK9-2210-QW');
    expect(result).toMatchObject({ verdict: 'registered', firstScan: true, flags: [] });
    expect(result.product?.name).toBe('Aurora Vitamin C Serum');
  });

  it('flags a reused code as suspicious, with reasons and the claimed product', async () => {
    const { service } = makeService();
    const result = await service.verifyCode('TS-7QH2-8841-ZP');
    expect(result).toMatchObject({ verdict: 'suspicious', scanCount: 142, firstScan: false });
    expect(result.flags).toEqual(['Code already used', 'Scanned in a different region']);
    expect(result.product).toBeDefined();
  });

  it('returns not_found without a product for unknown codes', async () => {
    const { service } = makeService();
    const result = await service.verifyCode('NOT-A-REAL-CODE');
    expect(result.verdict).toBe('not_found');
    expect(result.product).toBeUndefined();
  });

  it('is deterministic on its input and normalises the code', async () => {
    const { service } = makeService();
    const first = await service.verifyCode('TS-4XK9-2210-QW');
    const second = await service.verifyCode(' ts-4xk9-2210-qw ');
    // Each check is its own history row; everything else is the same.
    expect({ ...second, scanId: undefined }).toEqual({ ...first, scanId: undefined });
    expect(second.scanId).not.toBe(first.scanId);
  });

  it('writes every verification to history, newest first', async () => {
    const { service } = makeService();
    await service.verifyCode('TS-4XK9-2210-QW');
    await service.verifyCode('TS-7QH2-8841-ZP');
    await service.verifyCode('UNKNOWN');
    const history = await service.getHistory();
    expect(history.map((record) => [record.code, record.verdict, record.productName])).toEqual([
      ['UNKNOWN', 'not_found', 'Unknown product'],
      ['TS-7QH2-8841-ZP', 'suspicious', 'Halo Face Cream'],
      ['TS-4XK9-2210-QW', 'registered', 'Aurora Vitamin C Serum'],
    ]);
    expect(new Set(history.map((record) => record.id)).size).toBe(3);
    expect(history[0]?.scannedAt).toBe(NOW.toISOString());
  });

  it('fails the network-error demo code without recording it', async () => {
    const { service } = makeService();
    await expect(service.verifyCode('TS-ERR0-0000-00')).rejects.toThrow(/registry/);
    expect(await service.getHistory()).toEqual([]);
  });

  it('serves products and journeys, and rejects unknown ids', async () => {
    const { service } = makeService();
    expect((await service.getProduct('aurora-vitamin-c-serum')).batchNo).toBe('B-2024-0917');
    expect((await service.getJourney('aurora-vitamin-c-serum')).length).toBeGreaterThan(0);
    await expect(service.getProduct('nope')).rejects.toThrow('Product not found');
    await expect(service.getJourney('nope')).rejects.toThrow('Product not found');
  });

  it('issues a distinct reference per report and requires an issue type', async () => {
    const { service } = makeService();
    const a = await service.submitReport({ issueType: 'Looks fake' });
    const b = await service.submitReport({ issueType: 'Other', code: 'TS-7QH2-8841-ZP' });
    expect(a.ref).toMatch(/^TS-RP-\d+$/);
    expect(b.ref).not.toBe(a.ref);
    await expect(service.submitReport({ issueType: ' ' })).rejects.toThrow();
  });

  it('validates warranty registration', async () => {
    const { service } = makeService();
    const valid = { productId: 'aurora-vitamin-c-serum', name: 'Asha', email: 'asha@example.com', purchaseDate: '2026-09-01' };
    await expect(service.registerWarranty(valid)).resolves.toEqual({ ok: true });
    await expect(service.registerWarranty({ ...valid, productId: 'nope' })).rejects.toThrow('Product not found');
    await expect(service.registerWarranty({ ...valid, name: '  ' })).rejects.toThrow(/name/);
    await expect(service.registerWarranty({ ...valid, email: 'not-an-email' })).rejects.toThrow(/email/);
    await expect(service.registerWarranty({ ...valid, purchaseDate: '2026-09-14' })).rejects.toThrow(/future/);
  });
});
