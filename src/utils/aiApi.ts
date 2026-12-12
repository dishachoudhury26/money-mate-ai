import { getFirebaseAuthHeaders } from '../firebase';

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

export async function postAiEndpoint<T>(
  endpoint: string,
  payload: Record<string, unknown>,
  fallbackError: string,
): Promise<T> {
  const attempt = async (forceRefresh: boolean) => {
    const headers = await getFirebaseAuthHeaders(forceRefresh);
    return fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    });
  };

  let res = await attempt(false);
  if (res.status === 401) {
    // Retry once with a freshly minted Firebase ID token in case the cached token just expired
    res = await attempt(true);
  }

  const data = await readJsonSafe(res);
  if (!res.ok) {
    const serverMessage =
      data && typeof data.error === 'string' && data.error.trim() ? data.error.trim() : null;
    if (serverMessage) {
      throw new Error(serverMessage);
    }
    throw new Error(
      `Unable to reach MoneyMate AI server (HTTP ${res.status}). Please refresh and try again.`,
    );
  }

  if (!data) {
    throw new Error(fallbackError);
  }

  return data as T;
}
