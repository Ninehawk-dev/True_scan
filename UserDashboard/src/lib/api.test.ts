import { afterEach, describe, expect, it, vi } from 'vitest';
import { footprintMm, placementProblem } from '../components/ArtworkEditor';
import { ApiError, buildUrl, detailMessage, filenameFrom, request, setToken, setUnauthorizedHandler } from './api';
import type { ArtworkPage, Placement } from './types';

afterEach(() => {
  setToken(null);
  setUnauthorizedHandler(null);
  vi.unstubAllGlobals();
});

describe('detailMessage', () => {
  it('passes plain messages through', () => {
    expect(detailMessage('That brand isn’t yours', 'x')).toBe('That brand isn’t yours');
  });

  it('turns validation errors into readable field messages', () => {
    const detail = [
      { loc: ['body', 'product', 'description'], msg: 'Field required' },
      { loc: ['body', 'product', 'batch_no'], msg: 'Field required' },
    ];
    expect(detailMessage(detail, 'x')).toBe('Description: Field required · Batch number: Field required');
  });
});

describe('buildUrl', () => {
  it('drops empty query values', () => {
    expect(buildUrl('/api/brand/scans', { q: '', result: 'all', brand_id: 3, x: null })).toBe('/api/brand/scans?result=all&brand_id=3');
  });
});

describe('request', () => {
  it('sends the session token and signs out on 401', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ detail: 'Sign in required' }), { status: 401 }));
    vi.stubGlobal('fetch', fetchMock);
    const onUnauthorized = vi.fn();
    setToken('session-token');
    setUnauthorizedHandler(onUnauthorized);

    await expect(request('GET', '/api/auth/me')).rejects.toMatchObject({ status: 401, message: 'Sign in required' });
    expect(onUnauthorized).toHaveBeenCalledOnce();
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer session-token');
  });

  it('explains when the engine is unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))));
    const error = await request('GET', '/api/health').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
  });
});

describe('filenameFrom', () => {
  it('reads the engine’s download filename', () => {
    expect(filenameFrom('attachment; filename="Carton-run_PT-0011-PT-0012.pdf"', 'x.pdf')).toBe('Carton-run_PT-0011-PT-0012.pdf');
    expect(filenameFrom(null, 'x.pdf')).toBe('x.pdf');
  });
});

describe('placement rules (mirror the engine)', () => {
  const pages: ArtworkPage[] = [{ width_mm: 120, height_mm: 80, trim_box: true }];
  const base: Placement = { page: 0, x_mm: 90, y_mm: 50, size_mm: 15, rotation: 90, white_backing: true };

  it('sizes the code block with its white margin', () => {
    expect(footprintMm(15, true)).toBeCloseTo(24.68, 2);
    expect(footprintMm(7.5, false)).toBeCloseTo(11.34, 2);
  });

  it('accepts a code inside the trim and refuses one that runs off', () => {
    expect(placementProblem(base, pages)).toBeNull();
    expect(placementProblem({ ...base, x_mm: 100 }, pages)).toMatch(/runs off the page/);
    expect(placementProblem({ ...base, page: 3 }, pages)).toMatch(/page that exists/);
  });
});

describe('buildUrl with a path that already has a query', () => {
  it('joins with & instead of a second ?', () => {
    expect(buildUrl('/api/brand/print-jobs/1/files/0?preview=true', { brand_id: 1 })).toBe(
      '/api/brand/print-jobs/1/files/0?preview=true&brand_id=1',
    );
  });
});
