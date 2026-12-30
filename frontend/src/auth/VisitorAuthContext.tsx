import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { guestApi } from '../api/endpoints';
import {
  ApiError, clearVisitorAuth, getStoredVisitorUser, getVisitorRefreshToken, getVisitorToken,
  hasApiBase, storeVisitorAuth, type VisitorUser,
} from '../api/http';

interface VisitorAuthValue {
  user: VisitorUser | null;
  ready: boolean;
  login: (account: string, password: string) => Promise<void>;
  register: (username: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const VisitorAuthContext = createContext<VisitorAuthValue | null>(null);

export function VisitorAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<VisitorUser | null>(() => getStoredVisitorUser());
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    if (!getVisitorToken() && !getVisitorRefreshToken()) {
      setReady(true);
      return () => { alive = false; };
    }
    if (!hasApiBase()) {
      setReady(true);
      return () => { alive = false; };
    }
    guestApi
      .me()
      .then((me) => {
        if (!alive) return;
        setUser(me);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        // 断网/服务器暂时不可达时保留本机登录态（离线仍可看缓存资料）；
        // 只有服务器明确拒绝令牌（401/403）才清除登录。
        if (err instanceof ApiError && err.status === 0) {
          setReady(true);
          return;
        }
        clearVisitorAuth();
        setUser(null);
        setReady(true);
      });
    return () => { alive = false; };
  }, []);

  const login = useCallback(async (account: string, password: string) => {
    const bundle = await guestApi.login({ account, password });
    storeVisitorAuth(bundle.access_token, bundle.refresh_token, bundle.user);
    setUser(bundle.user);
  }, []);

  const register = useCallback(async (username: string, email: string, password: string) => {
    const bundle = await guestApi.register({
      username: username.trim() || undefined,
      email: email.trim() || undefined,
      password,
    });
    storeVisitorAuth(bundle.access_token, bundle.refresh_token, bundle.user);
    setUser(bundle.user);
  }, []);

  const logout = useCallback(async () => {
    try {
      await guestApi.logout();
    } catch {
      /* 即使服务器不可达，也让本地退出生效 */
    }
    clearVisitorAuth();
    setUser(null);
  }, []);

  const value = useMemo<VisitorAuthValue>(
    () => ({ user, ready, login, register, logout }),
    [user, ready, login, register, logout],
  );
  return <VisitorAuthContext.Provider value={value}>{children}</VisitorAuthContext.Provider>;
}

export function useVisitorAuth(): VisitorAuthValue {
  const ctx = useContext(VisitorAuthContext);
  if (!ctx) throw new Error('useVisitorAuth 必须在 VisitorAuthProvider 内使用');
  return ctx;
}
