import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ApiError, request, setToken, setUnauthorizedHandler, type Query } from './api';
import { isChallenge, type Account, type LoginResponse, type Permission, type SignedIn } from './types';

const TOKEN_KEY = 'userdashboard.token';
const VIEW_KEY = 'userdashboard.viewBrand';

export interface ViewBrand {
  id: number;
  name: string;
}

export type SessionStatus = 'loading' | 'unreachable' | 'signed-out' | 'signed-in';

/** What the password step produced: signed in, or a ticket that still needs an authenticator code. */
export type SignInResult = { kind: 'signed-in'; account: Account } | { kind: 'mfa'; mfaToken: string };

export interface SessionValue {
  status: SessionStatus;
  account: Account | null;
  signIn(username: string, password: string, keep: boolean): Promise<SignInResult>;
  /** Second step of sign-in, for roles that use an authenticator app. */
  verifyMfa(mfaToken: string, code: string, keep: boolean): Promise<Account>;
  signOut(): Promise<void>;
  refresh(): Promise<void>;
  /** The brand Godmode is looking at, or null. */
  viewBrand: ViewBrand | null;
  setViewBrand(brand: ViewBrand | null): void;
  /** Extra query for brand routes: Godmode must name the brand it acts on. */
  brandQuery: Query;
  can(permission: Permission): boolean;
  isBrandAdmin: boolean;
  isVendor: boolean;
  isVendorAdmin: boolean;
  /** A fine-grained permission from the server (job:download, job:declare…); vendor roles use these. */
  grants(key: string): boolean;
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

  const start = useCallback((result: SignedIn, keep: boolean) => {
    setToken(result.token);
    storeToken(result.token, keep);
    setAccount(result.account);
    setViewBrand(null);
    setStatus('signed-in');
    return result.account;
  }, [setViewBrand]);

  const signIn = useCallback(async (username: string, password: string, keep: boolean): Promise<SignInResult> => {
    const result = await request<LoginResponse>('POST', '/api/auth/login', { body: { username, password } });
    if (isChallenge(result)) return { kind: 'mfa', mfaToken: result.mfa_token };
    return { kind: 'signed-in', account: start(result, keep) };
  }, [start]);

  const verifyMfa = useCallback(async (mfaToken: string, code: string, keep: boolean) => {
    const result = await request<SignedIn>('POST', '/api/auth/mfa/verify', { body: { mfa_token: mfaToken, code } });
    return start(result, keep);
  }, [start]);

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
      verifyMfa,
      signOut,
      refresh,
      viewBrand: role === 'godmode' ? viewBrand : null,
      setViewBrand,
      brandQuery: godView && viewBrand ? { brand_id: viewBrand.id } : {},
      can: (permission: Permission) =>
        godView || role === 'brand_admin' || (role === 'brand_member' && (account?.permissions ?? []).includes(permission)),
      isBrandAdmin: godView || role === 'brand_admin',
      isVendor: role === 'vendor_admin' || role === 'vendor_operator',
      isVendorAdmin: role === 'vendor_admin',
      grants: (key: string) => (account?.permissions_granted ?? []).includes(key),
    };
  }, [status, account, signIn, verifyMfa, signOut, refresh, viewBrand, setViewBrand]);

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
