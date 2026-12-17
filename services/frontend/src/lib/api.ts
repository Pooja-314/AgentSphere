export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredTokens() {
  if (typeof window === 'undefined') return { accessToken: null, refreshToken: null, orgId: null };
  return {
    accessToken: localStorage.getItem('ags_access_token'),
    refreshToken: localStorage.getItem('ags_refresh_token'),
    orgId: localStorage.getItem('ags_org_id'),
  };
}

export function setStoredTokens(accessToken: string, refreshToken?: string, orgId?: string) {
  if (typeof window === 'undefined') return;
  localStorage.setItem('ags_access_token', accessToken);
  if (refreshToken) localStorage.setItem('ags_refresh_token', refreshToken);
  if (orgId) localStorage.setItem('ags_org_id', orgId);
}

export function clearStoredTokens() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('ags_access_token');
  localStorage.removeItem('ags_refresh_token');
  localStorage.removeItem('ags_org_id');
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit & { skipAuth?: boolean } = {}
): Promise<T> {
  const { accessToken, refreshToken, orgId } = getStoredTokens();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };

  if (!options.skipAuth && accessToken) {
    headers['Authorization'] = `Bearer ${accessToken}`;
  }
  if (orgId && !headers['X-Organization-Id']) {
    headers['X-Organization-Id'] = orgId;
  }

  let res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  // Attempt transparent refresh token rotation on 401
  if (res.status === 401 && !options.skipAuth && refreshToken) {
    const refreshRes = await fetch(`${API_BASE_URL}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (refreshRes.ok) {
      const refreshed = await refreshRes.json();
      setStoredTokens(refreshed.data.accessToken, refreshed.data.refreshToken);
      headers['Authorization'] = `Bearer ${refreshed.data.accessToken}`;
      res = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
    } else {
      clearStoredTokens();
    }
  }

  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiClientError(
      res.status,
      json?.error?.code || 'REQUEST_FAILED',
      json?.error?.message || `HTTP ${res.status}`,
      json?.error?.details
    );
  }
  return json.data as T;
}
