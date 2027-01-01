import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { download, downloadZips, errorText, fetchBytes, postForBytes, request, type Query } from './api';
import { useSession } from './session';

export interface Loaded<T> {
  data: T | undefined;
  error: string | null;
  loading: boolean;
  reload(): void;
  setData(update: (current: T | undefined) => T): void;
}

/** Load data for a screen; re-runs when deps change, keeps the last data while reloading. */
export function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, deps: unknown[]): Loaded<T> {
  const [data, setDataState] = useState<T | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    loadRef
      .current(controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setDataState(result);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorText(err));
        setLoading(false);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const setData = useCallback((update: (current: T | undefined) => T) => setDataState((current) => update(current)), []);
  return { data, error, loading, reload, setData };
}

/** Brand API calls, scoped to the brand Godmode is viewing when it is Godmode. */
export function useBrandApi() {
  const { brandQuery } = useSession();
  const brandId = brandQuery.brand_id;
  return useMemo(() => {
    const scoped = (query?: Query): Query => ({ ...query, ...(brandId === undefined ? {} : { brand_id: brandId }) });
    return {
      get: <T>(path: string, query?: Query, signal?: AbortSignal) => request<T>('GET', path, { query: scoped(query), signal }),
      post: <T>(path: string, body: unknown) => request<T>('POST', path, { body, query: scoped() }),
      postForm: <T>(path: string, form: FormData) => request<T>('POST', path, { form, query: scoped() }),
      putForm: <T>(path: string, form: FormData) => request<T>('PUT', path, { form, query: scoped() }),
      patch: <T>(path: string, body: unknown) => request<T>('PATCH', path, { body, query: scoped() }),
      patchPut: <T>(path: string, body: unknown) => request<T>('PUT', path, { body, query: scoped() }),
      del: <T>(path: string) => request<T>('DELETE', path, { query: scoped() }),
      download: (path: string, query: Query | undefined, fallbackName: string) => download(path, scoped(query), fallbackName),
      downloadZips: (path: string, fallbackName: string, files?: number, onPart?: (part: number, parts: number) => void) => downloadZips(path, scoped(), fallbackName, files, onPart),
      bytes: (path: string, query?: Query) => fetchBytes(path, scoped(query)),
      postForBytes: (path: string, body: unknown) => postForBytes(path, body, scoped()),
    };
  }, [brandId]);
}

/** Run an async action with a busy flag and an error message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async <T>(action: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await action();
    } catch (err) {
      setError(errorText(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
