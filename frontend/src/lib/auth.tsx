import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from './api';
import type { Me, Scope, User } from './types';

interface AuthState {
  me: Me | null;
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (scope: Scope) => boolean;
  isAdmin: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const data = await api.me();
      setMe(data);
    } catch {
      setMe(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const handler = () => setMe(null);
    window.addEventListener('vaultline:unauthorized', handler);
    return () => window.removeEventListener('vaultline:unauthorized', handler);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    await api.login(email, password);
    const data = await api.me();
    setMe(data);
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setMe(null);
    }
  }, []);

  const can = useCallback(
    (scope: Scope) => {
      if (!me) return false;
      if (me.via === 'api') return me.scopes.includes(scope);
      if (me.user.role === 'admin') return true;
      if (me.user.role === 'editor') return ['files:read', 'files:write', 'files:delete', 'folders:write', 'stats:read'].includes(scope);
      return ['files:read', 'stats:read'].includes(scope);
    },
    [me],
  );

  const value = useMemo<AuthState>(
    () => ({
      me,
      user: me?.user ?? null,
      loading,
      login,
      logout,
      refresh,
      can,
      isAdmin: me?.user.role === 'admin',
    }),
    [me, loading, login, logout, refresh, can],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside AuthProvider');
  return context;
}
