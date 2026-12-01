'use client';

import type { UserResponse } from '@trf/shared';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';

type User = UserResponse['user'];

interface Auth {
  /** `undefined` while the session is still being checked. */
  user: User | null | undefined;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<Auth | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    api.me(controller.signal).then(
      (response) => {
        setUser(response.user);
      },
      () => {
        if (!controller.signal.aborted) setUser(null);
      },
    );
    return () => {
      controller.abort();
    };
  }, []);

  const auth = useMemo<Auth>(
    () => ({
      user,
      login: async (email, password) => {
        setUser((await api.login(email, password)).user);
      },
      register: async (email, password) => {
        setUser((await api.register(email, password)).user);
      },
      logout: async () => {
        await api.logout();
        setUser(null);
      },
    }),
    [user],
  );

  return <AuthContext.Provider value={auth}>{children}</AuthContext.Provider>;
}

export function useAuth(): Auth {
  const auth = useContext(AuthContext);
  if (!auth) throw new Error('useAuth needs an AuthProvider');
  return auth;
}
