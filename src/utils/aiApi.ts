import { apiRequest } from '../lib/session';

export async function postAiEndpoint<T>(
  endpoint: string,
  payload: Record<string, unknown>,
  fallbackError: string,
): Promise<T> {
  return apiRequest<T>(endpoint, {
    method: 'POST',
    body: payload,
    requireAuth: true,
    fallbackError,
  });
}
