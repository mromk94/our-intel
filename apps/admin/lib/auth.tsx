'use client';

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, getToken, setToken } from './api';

/** Staff roles — mirror of the backend UserRole enum. */
export type StaffRole =
  | 'USER' | 'ANALYST' | 'SUPPORT_AGENT' | 'VERIFICATION_REVIEWER'
  | 'MODERATOR' | 'GEO_ADMIN' | 'TRUST_SAFETY_LEAD' | 'ELECTORAL_ADMIN'
  | 'PLATFORM_ADMIN' | 'SUPER_ADMIN';

export const STAFF: StaffRole[] = [
  'ANALYST', 'SUPPORT_AGENT', 'VERIFICATION_REVIEWER', 'MODERATOR',
  'GEO_ADMIN', 'TRUST_SAFETY_LEAD', 'PLATFORM_ADMIN', 'SUPER_ADMIN',
];
export const MODERATION: StaffRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD', 'MODERATOR'];
export const VERIFICATION: StaffRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD', 'VERIFICATION_REVIEWER', 'MODERATOR'];
export const TRUST_SAFETY: StaffRole[] = ['PLATFORM_ADMIN', 'TRUST_SAFETY_LEAD'];
export const GEOGRAPHY: StaffRole[] = ['PLATFORM_ADMIN', 'GEO_ADMIN'];
export const PLATFORM: StaffRole[] = ['PLATFORM_ADMIN'];
/** Elections only — deliberately not part of STAFF. */
export const ELECTORAL: StaffRole[] = ['PLATFORM_ADMIN', 'ELECTORAL_ADMIN'];

export interface Me {
  id: string;
  handle: string;
  role: StaffRole;
}

interface AuthCtx {
  me: Me | null;
  loading: boolean;
  can: (roles: StaffRole[]) => boolean;
  signIn: (handle: string) => Promise<string | null>;
  signOut: () => void;
}

const Ctx = createContext<AuthCtx>({
  me: null, loading: true, can: () => false,
  signIn: async () => null, signOut: () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!getToken()) { setLoading(false); return; }
    api.get<Me>('/v1/users/me').then((r) => {
      if (r.ok && r.data) setMe(r.data);
      else setToken(null);
      setLoading(false);
    });
  }, []);

  const can = useCallback((roles: StaffRole[]) => {
    if (!me) return false;
    return me.role === 'SUPER_ADMIN' || roles.includes(me.role);
  }, [me]);

  const signIn = useCallback(async (handle: string) => {
    const r = await api.post<{ token: string }>(
      '/v1/auth/dev-session', { handle }, false,
    );
    if (!r.ok || !r.data?.token) return r.error ?? 'Sign-in failed';
    setToken(r.data.token);
    const m = await api.get<Me>('/v1/users/me');
    if (!m.ok || !m.data) { setToken(null); return 'Could not load profile'; }
    setMe(m.data);
    return null;
  }, []);

  const signOut = useCallback(() => { setToken(null); setMe(null); }, []);

  return (
    <Ctx.Provider value={{ me, loading, can, signIn, signOut }}>
      {children}
    </Ctx.Provider>
  );
}

export const useAuth = () => useContext(Ctx);
