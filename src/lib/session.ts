// In-memory bearer token store for authenticated API requests (never persisted in Web Storage)
let accessToken: string | null = null;
let refreshToken: string | null = null;
let refreshInFlight: Promise<boolean> | null = null;

export function setAuthTokens(tokens: { accessToken: string; refreshToken?: string | null }): void {
  accessToken = tokens.accessToken;
  refreshToken = tokens.refreshToken ?? null;
}

export function clearAuthTokens(): void {
  accessToken = null;
  refreshToken = null;
}

export function getAccessToken(): string | null {
  return accessToken;
}

async function readJsonSafe(res: Response): Promise<Record<string, unknown> | null> {
  const text = await res.text();
  if (!text) return null;
  try {
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function tryRefreshSession(): Promise<boolean> {
  if (!refreshToken) return false;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) {
        clearAuthTokens();
        return false;
      }
      const data = await readJsonSafe(res);
      if (data && typeof data.accessToken === 'string' && data.accessToken) {
        accessToken = data.accessToken;
        if (typeof data.refreshToken === 'string' && data.refreshToken) {
          refreshToken = data.refreshToken;
        }
        return true;
      }
      clearAuthTokens();
      return false;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  requireAuth?: boolean;
  fallbackError?: string;
}

export async function apiRequest<T>(
  endpoint: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, requireAuth = true, fallbackError } = options;

  const execute = async (): Promise<Response> => {
    const headers: Record<string, string> = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    if (requireAuth) {
      if (!accessToken) {
        throw new Error('You must be signed in to perform this action.');
      }
      headers.Authorization = `Bearer ${accessToken}`;
    }
    return fetch(endpoint, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  };

  let res = await execute();
  if (res.status === 401 && requireAuth && refreshToken) {
    const refreshed = await tryRefreshSession();
    if (refreshed) {
      res = await execute();
    }
  }

  const data = await readJsonSafe(res);
  if (!res.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim() ? data.error.trim() : null;
    if (serverMessage) {
      throw new Error(serverMessage);
    }
    throw new Error(
      fallbackError || `Request failed (HTTP ${res.status}). Please refresh and try again.`,
    );
  }

  if (!data) {
    throw new Error(fallbackError || 'Received an empty response from the server.');
  }

  return data as T;
}
