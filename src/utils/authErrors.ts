import { FirebaseError } from 'firebase/app';

/**
 * Converts Firebase Authentication error codes into clear, actionable messages for users.
 */
export function formatFirebaseAuthError(error: unknown): string {
  const code =
    error instanceof FirebaseError
      ? error.code
      : typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';

  switch (code) {
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Please sign in or reset your password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password is too weak. Please choose a password with at least 6 characters.';
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes before trying again or reset your password.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact support for assistance.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing authentication. Please try again.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.';
    case 'auth/cancelled-popup-request':
      return 'Another sign-in popup is already open. Please finish or close it first.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Try signing in with your original method.';
    case 'auth/operation-not-allowed':
      return 'This sign-in method is not enabled for this Firebase project. Please verify your Firebase Console Authentication settings.';
    case 'auth/unauthorized-domain':
      return 'This domain is not authorized for Google Sign-In in your Firebase Console Authentication settings.';
    case 'auth/network-request-failed':
      return 'Network error while contacting Firebase. Check your internet connection and try again.';
    case 'auth/missing-password':
      return 'Please enter your password.';
    case 'auth/missing-email':
      return 'Please enter your email address.';
    default: {
      if (error instanceof Error && error.message) {
        return error.message.replace(/^Firebase:\s*/i, '').trim();
      }
      return 'Authentication failed. Please try again.';
    }
  }
}
