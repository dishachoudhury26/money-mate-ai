/**
 * Normalizes authentication error messages into clear, actionable messages for users.
 */
export function formatAuthError(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message || '')
        : String(error || '');

  const normalized = raw.trim();
  const lower = normalized.toLowerCase();

  if (!normalized) {
    return 'Authentication failed. Please try again.';
  }
  if (lower.includes('invalid login credentials')) {
    return 'Invalid email or password. Please check your credentials and try again.';
  }
  if (lower.includes('email not confirmed')) {
    return 'Please confirm your email address via the verification link sent by Supabase before signing in.';
  }
  if (lower.includes('user already registered') || lower.includes('already been registered')) {
    return 'An account with this email already exists. Please sign in or reset your password.';
  }
  if (lower.includes('password should be at least')) {
    return 'Password is too weak. Please choose a password with at least 6 characters.';
  }
  if (lower.includes('rate limit') || lower.includes('too many requests')) {
    return 'Too many attempts. Please wait a few minutes and try again.';
  }
  if (lower.includes('supabase is not configured')) {
    return normalized;
  }

  return normalized;
}
