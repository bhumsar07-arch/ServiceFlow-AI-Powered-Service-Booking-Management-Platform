import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onSessionExpired } from '../services/api.js';
import { authApi } from '../services/endpoints.js';

/**
 * Who is logged in, available to every component.
 *
 * The session itself lives in HTTP-only cookies the browser manages. This
 * context only holds the user's PUBLIC details (name, role) for rendering.
 * On page load we ask /auth/me; the Axios interceptor refreshes the session
 * automatically if the access cookie has expired.
 */
const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | ready

  useEffect(() => {
    let cancelled = false;
    authApi
      .me()
      .then(({ user: me }) => !cancelled && setUser(me))
      .catch(() => !cancelled && setUser(null))
      .finally(() => !cancelled && setStatus('ready'));
    const stop = onSessionExpired(() => setUser(null));
    return () => {
      cancelled = true;
      stop();
    };
  }, []);

  const login = useCallback(async (credentials) => {
    const { user: me } = await authApi.login(credentials);
    setUser(me);
    return me;
  }, []);

  const register = useCallback(async (details) => {
    const { user: me } = await authApi.register(details);
    setUser(me);
    return me;
  }, []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout();
    } finally {
      setUser(null);
    }
  }, []);

  const value = useMemo(() => ({ user, status, login, register, logout, setUser }), [user, status, login, register, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/** Where each role lands after logging in. */
export const HOME_BY_ROLE = { CUSTOMER: '/bookings', PROVIDER: '/provider', ADMIN: '/admin' };
