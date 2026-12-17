'use client';

import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest, clearStoredTokens, getStoredTokens, setStoredTokens } from './api';

export interface UserInfo {
  id: string;
  email: string;
  fullName: string;
  isPlatformAdmin: boolean;
}

export interface MembershipInfo {
  organizationId: string;
  role: string;
  organization?: { id: string; name: string; slug: string };
}

interface AuthContextValue {
  user: UserInfo | null;
  memberships: MembershipInfo[];
  activeOrgId: string | null;
  activeRole: string | null;
  loading: boolean;
  darkMode: boolean;
  toggleDarkMode: () => void;
  setActiveOrgId: (orgId: string) => void;
  refreshProfile: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } },
      })
  );

  const [user, setUser] = useState<UserInfo | null>(null);
  const [memberships, setMemberships] = useState<MembershipInfo[]>([]);
  const [activeOrgId, setActiveOrgIdState] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [darkMode, setDarkMode] = useState(false);

  useEffect(() => {
    const savedTheme = localStorage.getItem('ags_theme');
    if (savedTheme === 'dark') {
      setDarkMode(true);
      document.documentElement.classList.add('dark');
    }
  }, []);

  const toggleDarkMode = useCallback(() => {
    setDarkMode((prev) => {
      const next = !prev;
      localStorage.setItem('ags_theme', next ? 'dark' : 'light');
      document.documentElement.classList.toggle('dark', next);
      return next;
    });
  }, []);

  const setActiveOrgId = useCallback((orgId: string) => {
    setActiveOrgIdState(orgId);
    localStorage.setItem('ags_org_id', orgId);
    queryClient.invalidateQueries();
  }, [queryClient]);

  const refreshProfile = useCallback(async () => {
    const { accessToken, orgId } = getStoredTokens();
    if (!accessToken) {
      setUser(null);
      setMemberships([]);
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest<{
        user: UserInfo;
        memberships: MembershipInfo[];
      }>('/auth/me');
      setUser(data.user);
      setMemberships(data.memberships);
      const validOrg =
        data.memberships.find((m) => m.organizationId === orgId)?.organizationId ||
        data.memberships[0]?.organizationId ||
        null;
      setActiveOrgIdState(validOrg);
      if (validOrg) localStorage.setItem('ags_org_id', validOrg);
    } catch {
      clearStoredTokens();
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshProfile();
  }, [refreshProfile]);

  const login = useCallback(async (email: string, password: string) => {
    const data = await apiRequest<{
      user: UserInfo;
      memberships: MembershipInfo[];
      accessToken: string;
      refreshToken: string;
    }>('/auth/login', {
      method: 'POST',
      skipAuth: true,
      body: JSON.stringify({ email, password }),
    });
    const firstOrg = data.memberships[0]?.organizationId;
    setStoredTokens(data.accessToken, data.refreshToken, firstOrg);
    setUser(data.user);
    setMemberships(data.memberships);
    setActiveOrgIdState(firstOrg || null);
  }, []);

  const logout = useCallback(async () => {
    const { refreshToken } = getStoredTokens();
    try {
      await apiRequest('/auth/logout', {
        method: 'POST',
        body: JSON.stringify({ refreshToken }),
      });
    } catch {
      // ignore network error on logout
    }
    clearStoredTokens();
    setUser(null);
    setMemberships([]);
    setActiveOrgIdState(null);
    queryClient.clear();
  }, [queryClient]);

  const activeRole =
    memberships.find((m) => m.organizationId === activeOrgId)?.role ||
    (user?.isPlatformAdmin ? 'PLATFORM_ADMIN' : null);

  return (
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          user,
          memberships,
          activeOrgId,
          activeRole,
          loading,
          darkMode,
          toggleDarkMode,
          setActiveOrgId,
          refreshProfile,
          login,
          logout,
        }}
      >
        {children}
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside Providers');
  return ctx;
}
