'use client';

import { usePathname } from 'next/navigation';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { clearToken, getToken, goToLogin } from '@/lib/auth';
import type { AuthUser } from '@/lib/types';

type AuthContextValue = { user: AuthUser | null; signOut: () => Promise<void> };

const AuthContext = createContext<AuthContextValue>({ user: null, signOut: async () => undefined });

/** The signed-in user, or null on the sign-in page. */
export function useAuth() {
  return useContext(AuthContext);
}

/** True when the signed-in user may promote, roll back, link codes and manage users. */
export function useIsAdmin() {
  return useAuth().user?.role === 'admin';
}

/**
 * Wraps every page. Pages other than /login show only after the user is known; with no valid
 * sign-in, the person is sent to /login. (The API checks every request itself; this is for the screen.)
 */
export function AuthProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const onLogin = pathname === '/login';
  const [user, setUser] = useState<AuthUser | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (onLogin) return;
    if (!getToken()) return goToLogin();
    let cancelled = false;
    api.me().then(
      (me) => {
        if (cancelled) return;
        if (me.mustChangePassword) window.location.assign('/login?change=1');
        else setUser(me);
      },
      (e: Error & { status?: number }) => {
        if (!cancelled && e.status !== 401) setError(e.message);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [onLogin]);

  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      clearToken();
      window.location.assign('/login');
    }
  }, []);

  if (onLogin) return <>{children}</>;
  if (error) {
    return (
      <main className="page">
        <p className="error-text" role="alert">
          {error}
        </p>
      </main>
    );
  }
  if (!user) {
    return (
      <main className="page" aria-busy="true">
        <p className="hint">Checking your sign-in…</p>
      </main>
    );
  }
  return <AuthContext.Provider value={{ user, signOut }}>{children}</AuthContext.Provider>;
}
