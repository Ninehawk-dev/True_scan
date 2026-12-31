import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  QR_SIDES, cornerQr, defaultJoinedQr, defaultQr, footprintMm, joinedQr, markSizeMm, placementProblem, withJoinedQr, withQrFor,
} from '../components/ArtworkEditor';
import { ApiError, buildUrl, detailMessage, filenameFrom, request, setStepUpHandler, setToken, setUnauthorizedHandler } from './api';
import type { ArtworkPage, Placement } from './types';

afterEach(() => {
  setToken(null);
  setUnauthorizedHandler(null);
  setStepUpHandler(null);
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

  it('asks for a fresh code on step_up_required, then sends the request again', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ detail: 'Enter a fresh code', code: 'step_up_required' }), { status: 403 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ id: 7 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    setToken('session-token');
    const ask = vi.fn(async () => true);
    setStepUpHandler(ask);

    await expect(request('POST', '/api/brand/print-jobs', { body: { name: 'x' } })).resolves.toEqual({ id: 7 });
    expect(ask).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('reports the 403 when the person cancels the code prompt, and never asks twice', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ detail: 'Enter a fresh code', code: 'step_up_required' }), { status: 403 }));
    vi.stubGlobal('fetch', fetchMock);
    setToken('session-token');
    const ask = vi.fn(async () => false);
    setStepUpHandler(ask);

    await expect(request('POST', '/api/brand/vendors', { body: { vendor_id: 1 } })).rejects.toMatchObject({ status: 403, code: 'step_up_required' });
    expect(ask).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("doesn't sign anyone out for a wrong authenticator code", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: "That code didn't work.", code: 'invalid_code' }), { status: 401 })));
    const onUnauthorized = vi.fn();
    setToken('session-token');
    setUnauthorizedHandler(onUnauthorized);

    await expect(request('POST', '/api/auth/mfa/stepup', { body: { code: '000000' } })).rejects.toMatchObject({ status: 401, code: 'invalid_code' });
    expect(onUnauthorized).not.toHaveBeenCalled();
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

  it('keeps the QR at least 12 mm, on the page and clear of the code', () => {
    const at = { x_mm: 5, y_mm: 5 };
    expect(placementProblem({ ...base, qr: { ...at, size_mm: 14 } }, pages)).toBeNull();
    expect(placementProblem({ ...base, qr: { ...at, size_mm: 11 } }, pages)).toMatch(/at least 12 mm/);
    expect(placementProblem({ ...base, qr: { x_mm: 110, y_mm: 5, size_mm: 14 } }, pages)).toMatch(/runs off the page/);
    expect(placementProblem({ ...base, qr: { x_mm: 92, y_mm: 52, size_mm: 14 } }, pages)).toMatch(/on top of the SecureCode/);
  });

  it('finds a place for a new QR that passes the same rules', () => {
    const qr = defaultQr(pages[0] as ArtworkPage, base);
    expect(qr.size_mm).toBeGreaterThanOrEqual(12);
    expect(placementProblem({ ...base, qr }, pages)).toBeNull();
  });

  // The same numbers as backend/tests/test_lifecycle.py (artwork.joined_qr): the two must agree.
  it('joins a QR to the code as one mark, centred on it and touching its footprint', () => {
    const small: Placement = { page: 0, x_mm: 30, y_mm: 30, size_mm: 7.5, rotation: 0, white_backing: true };
    const foot = footprintMm(7.5, true);
    const off = Math.round(((foot - 12) / 2) * 1000) / 1000;
    expect(joinedQr(small, 'left')).toEqual({ joined: 'left', x_mm: 18, y_mm: 30 + off, size_mm: 12 });
    expect(joinedQr(small, 'right')).toEqual({ joined: 'right', x_mm: Math.round((30 + foot) * 1000) / 1000, y_mm: 30 + off, size_mm: 12 });
    expect(joinedQr(small, 'above')).toEqual({ joined: 'above', x_mm: 30 + off, y_mm: 18, size_mm: 12 });
    // Beside the 15 mm pattern the QR stops at 16 mm; without the white margin it keeps 1 mm clear.
    expect(joinedQr({ ...small, size_mm: 15 }, 'left')).toMatchObject({ size_mm: 16, x_mm: 14 });
    expect(joinedQr({ ...small, white_backing: false }, 'left').x_mm).toBe(17);
    const [w, h] = markSizeMm(small, joinedQr(small, 'left'));
    expect(w).toBeCloseTo(25.34, 2);
    expect(h).toBeCloseTo(13.34, 2);
  });

  it('a joined QR touching the code is not an overlap, and is refused where it has no room', () => {
    const small: Placement = { page: 0, x_mm: 30, y_mm: 30, size_mm: 7.5, rotation: 0, white_backing: true };
    for (const side of QR_SIDES) expect(placementProblem({ ...small, qr: joinedQr(small, side) }, pages)).toBeNull();
    const edge = { ...small, x_mm: 5 };
    expect(placementProblem({ ...edge, qr: joinedQr(edge, 'left') }, pages)).toMatch(/joined on that side runs off the page/);
    // A new QR joins on the first side with room: left here has none, so it goes right.
    expect(defaultJoinedQr(pages[0] as ArtworkPage, edge)?.joined).toBe('right');
    expect(defaultJoinedQr(pages[0] as ArtworkPage, small)?.joined).toBe('left');
  });

  it('a joined QR follows the code when the code moves or changes size', () => {
    const small: Placement = { page: 0, x_mm: 30, y_mm: 30, size_mm: 7.5, rotation: 0, white_backing: true };
    const moved = withJoinedQr({ ...small, x_mm: 50, qr: joinedQr(small, 'left') });
    expect(moved.qr?.x_mm).toBe(38);
    const free = { x_mm: 5, y_mm: 5, size_mm: 14 };
    expect(withJoinedQr({ ...small, x_mm: 50, qr: free }).qr).toEqual(free);      // a free QR stays where it was put
    // What the QR opens stays as chosen when the code moves.
    const common = withJoinedQr({ ...small, x_mm: 50, qr: { ...joinedQr(small, 'below'), link: 'common' } });
    expect(common.qr).toMatchObject({ joined: 'below', link: 'common' });
  });

  // The numbers artwork.corner_qr gives for the same placements: the two must agree.
  it('puts the small QR in the corner of the code, turning and growing with it', () => {
    const small: Placement = { page: 0, x_mm: 30, y_mm: 30, size_mm: 7.5, rotation: 0, white_backing: true };
    const at = (changes: Partial<Placement>) => {
      const { x_mm, y_mm, size_mm } = cornerQr({ ...small, ...changes });
      return [x_mm, y_mm, size_mm];
    };
    expect(at({})).toEqual([38.792, 29.619, 4.929]);
    expect(at({ rotation: 90 })).toEqual([38.792, 38.792, 4.929]);
    expect(at({ rotation: 180 })).toEqual([29.619, 38.792, 4.929]);
    expect(at({ rotation: 270 })).toEqual([29.619, 29.619, 4.929]);
    expect(at({ size_mm: 15 })).toEqual([46.583, 28.238, 9.857]);
    expect(at({ white_backing: false })).toEqual([37.792, 28.619, 4.929]);
    expect(markSizeMm(small, cornerQr(small))[0]).toBeCloseTo(13.72, 2);
  });

  it('allows the corner QR under 12 mm and over the code, but not off the page', () => {
    const small: Placement = { page: 0, x_mm: 30, y_mm: 30, size_mm: 7.5, rotation: 0, white_backing: true };
    expect(placementProblem({ ...small, qr: cornerQr(small) }, pages)).toBeNull();
    const top = { ...small, y_mm: 0 };
    expect(placementProblem({ ...top, qr: cornerQr(top) }, pages)).toMatch(/corner reaches just past the code/);
    expect(withJoinedQr({ ...small, x_mm: 50, qr: cornerQr(small) }).qr).toEqual(cornerQr({ ...small, x_mm: 50 }));
  });

  it('gives a colour label the corner QR and never leaves it on a classic label', () => {
    const page = pages[0] as ArtworkPage;
    const free: Placement = { page: 0, x_mm: 5, y_mm: 5, size_mm: 7.5, rotation: 0, white_backing: true, qr: { x_mm: 40, y_mm: 5, size_mm: 14 } };
    const colour = withQrFor('NH-C1', free, page);
    expect(colour.qr?.joined).toBe('corner');
    expect(withQrFor('NH-C1', colour, page)).toBe(colour);
    expect(withQrFor('classic', free, page)).toBe(free);
    const classic = withQrFor('classic', colour, page);
    expect(classic.qr?.joined).toBeUndefined();
    expect(placementProblem(classic, pages)).toBeNull();
  });
});

describe('buildUrl with a path that already has a query', () => {
  it('joins with & instead of a second ?', () => {
    expect(buildUrl('/api/brand/print-jobs/1/files/0?preview=true', { brand_id: 1 })).toBe(
      '/api/brand/print-jobs/1/files/0?preview=true&brand_id=1',
    );
  });
});
