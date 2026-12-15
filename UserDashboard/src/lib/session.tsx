import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, request, setToken, setUnauthorizedHandler, type Query } from './api';
import type { Account, LoginResponse, Permission } from './types';

const TOKEN_KEY = 'userdashboard.token';
const VIEW_KEY = 'userdashboard.viewBrand';

export interface ViewBrand {
  id: number;
  name: string;
}

export type SessionStatus = 'loading' | 'unreachable' | 'signed-out' | 'signed-in';

export interface SessionValue {
  status: SessionStatus;
  account: Account | null;
  signIn(username: string, password: string, keep: boolean): Promise<Account>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  /** The brand Godmode is looking at, or null. */
  viewBrand: ViewBrand | null;
  setViewBrand(brand: ViewBrand | null): void;
  /** Extra query for brand routes: Godmode must name the brand it acts on. */
  brandQuery: Query;
  can(permission: Permission): boolean;
  isBrandAdmin: boolean;
}

const SessionContext = createContext<SessionValue | null>(null);

function readToken(): string | null {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function storeToken(token: string | null, keep: boolean): void {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(TOKEN_KEY);
    if (token) (keep ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
  } catch {
    // Storage blocked (private mode): the session lasts until the tab reloads.
  }
}

function readViewBrand(): ViewBrand | null {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY);
    const parsed = raw ? (JSON.parse(raw) as ViewBrand) : null;
    return parsed && typeof parsed.id === 'number' && typeof parsed.name === 'string' ? parsed : null;
  } catch {
    return null;
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>(() => (readToken() ? 'loading' : 'signed-out'));
  const [account, setAccount] = useState<Account | null>(null);
  const [viewBrand, setViewBrandState] = useState<ViewBrand | null>(readViewBrand);

  const setViewBrand = useCallback((brand: ViewBrand | null) => {
    setViewBrandState(brand);
    try {
      if (brand) sessionStorage.setItem(VIEW_KEY, JSON.stringify(brand));
      else sessionStorage.removeItem(VIEW_KEY);
    } catch {
      // ignore
    }
  }, []);

  const clear = useCallback(() => {
    storeToken(null, false);
    setToken(null);
    setAccount(null);
    setViewBrand(null);
    setStatus('signed-out');
  }, [setViewBrand]);

  useEffect(() => {
    setUnauthorizedHandler(clear);
    return () => setUnauthorizedHandler(null);
  }, [clear]);

  const refresh = useCallback(async () => {
    const stored = readToken();
    if (!stored) {
      clear();
      return;
    }
    setToken(stored);
    try {
      const me = await request<Account>('GET', '/api/auth/me');
      setAccount(me);
      setStatus('signed-in');
    } catch (error) {
      if (error instanceof ApiError && error.status === 0) setStatus('unreachable');
      else clear();
    }
  }, [clear]);

  useEffect(() => {
    if (readToken()) void refresh();
  }, [refresh]);

  const signIn = useCallback(async (username: string, password: string, keep: boolean) => {
    const result = await request<LoginResponse>('POST', '/api/auth/login', { body: { username, password } });
    setToken(result.token);
    storeToken(result.token, keep);
    setAccount(result.account);
    setViewBrand(null);
    setStatus('signed-in');
    return result.account;
  }, [setViewBrand]);

  const signOut = useCallback(async () => {
    try {
      await request('POST', '/api/auth/logout');
    } catch {
      // Signing out locally still ends this device's access.
    }
    clear();
  }, [clear]);

  const value = useMemo<SessionValue>(() => {
    const role = account?.role;
    const godView = role === 'godmode' && viewBrand !== null;
    return {
      status,
      account,
      signIn,
      signOut,
      refresh,
      viewBrand: role === 'godmode' ? viewBrand : null,
      setViewBrand,
      brandQuery: godView && viewBrand ? { brand_id: viewBrand.id } : {},
      can: (permission: Permission) =>
        godView || role === 'brand_admin' || (role === 'brand_member' && (account?.permissions ?? []).includes(permission)),
      isBrandAdmin: godView || role === 'brand_admin',
    };
  }, [status, account, signIn, signOut, refresh, viewBrand, setViewBrand]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
