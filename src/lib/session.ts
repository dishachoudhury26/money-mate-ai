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

interface ParsedResponseBody {
  json: Record<string, unknown> | null;
  rawText: string;
  isHtml: boolean;
}

async function readResponseSafe(res: Response): Promise<ParsedResponseBody> {
  const rawText = await res.text();
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const trimmed = rawText.trim();
  const looksLikeHtml =
    contentType.includes('text/html') ||
    trimmed.startsWith('<!doctype') ||
    trimmed.startsWith('<!DOCTYPE') ||
    trimmed.startsWith('<html');

  if (!trimmed) {
    return { json: null, rawText: '', isHtml: looksLikeHtml };
  }

  try {
    const parsed = JSON.parse(trimmed);
    const json =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    return { json, rawText: trimmed, isHtml: false };
  } catch {
    return { json: null, rawText: trimmed, isHtml: looksLikeHtml };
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
      const { json: data } = await readResponseSafe(res);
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

  const { json: data, rawText, isHtml } = await readResponseSafe(res);

  if (!res.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim() ? data.error.trim() : null;
    if (serverMessage) {
      throw new Error(serverMessage);
    }
    if (isHtml) {
      throw new Error(
        `${fallbackError || 'Request failed'} (Backend returned HTML HTTP ${res.status} for ${endpoint}. Ensure the Node server is running and Secrets are configured in deployment.)`,
      );
    }
    const snippet = rawText ? `: ${rawText.slice(0, 140)}` : '';
    throw new Error(
      `${fallbackError || 'Request failed'} (HTTP ${res.status}${snippet})`,
    );
  }

  if (!data) {
    if (isHtml) {
      throw new Error(
        `${fallbackError || 'Request failed'} (Backend API returned HTML instead of JSON for ${endpoint}. This usually means the deployment is serving static files without the Express server.)`,
      );
    }
    throw new Error(
      `${fallbackError || 'Received an empty response from the server.'} (HTTP ${res.status})`,
    );
  }

  return data as T;
}
