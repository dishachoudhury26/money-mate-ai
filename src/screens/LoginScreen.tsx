import React, { useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { SCHEMA_LIMITS } from '../types';

type AuthViewMode = 'login' | 'signup' | 'reset';

export const LoginScreen: React.FC = () => {
  const {
    loginWithEmail,
    registerWithEmail,
    signInWithGoogle,
    resetPassword,
    authError,
    clearAuthError,
  } = useFinance();

  const [mode, setMode] = useState<AuthViewMode>('login');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [allowance, setAllowance] = useState('5000');
  const [showPassword, setShowPassword] = useState(false);

  const [localError, setLocalError] = useState<string | null>(null);
  const [resetSuccessMessage, setResetSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);

  const isSignup = mode === 'signup';
  const isReset = mode === 'reset';
  const busy = submitting || googleBusy;
  const displayedError = localError || authError;

  const switchMode = (next: AuthViewMode) => {
    setMode(next);
    setLocalError(null);
    setResetSuccessMessage(null);
    clearAuthError();
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setResetSuccessMessage(null);
    setGoogleBusy(true);
    try {
      await signInWithGoogle();
    } catch {
      // Error surfaced via FinanceContext authError
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSuccessMessage(null);
    clearAuthError();

    if (isReset) {
      const cleanEmail = email.trim();
      if (!cleanEmail) {
        setLocalError('Please enter your email address.');
        return;
      }
      setSubmitting(true);
      try {
        await resetPassword(cleanEmail);
        setResetSuccessMessage(
          `Password reset link sent to ${cleanEmail}. Check your inbox (and spam folder) to set a new password.`,
        );
      } catch {
        // Error surfaced via FinanceContext authError
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (isSignup) {
      if (!fullName.trim()) {
        setLocalError('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        setLocalError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setLocalError('Passwords do not match. Please re-enter your password.');
        return;
      }
      const cleanedAllowance = allowance.replace(/[₹,\s]/g, '').trim();
      const numericAllowance = cleanedAllowance === '' ? 0 : Number(cleanedAllowance);
      if (!Number.isFinite(numericAllowance) || numericAllowance < 0 || numericAllowance > 10000000) {
        setLocalError('Please enter a valid monthly allowance between ₹0 and ₹1,00,00,000.');
        return;
      }

      setSubmitting(true);
      try {
        await registerWithEmail({
          fullName: fullName.trim(),
          email: email.trim(),
          password,
          monthlyAllowance: numericAllowance,
        });
      } catch {
        // Error surfaced via FinanceContext authError
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Login flow
    if (!email.trim() || !password) {
      setLocalError('Please enter your email address and password.');
      return;
    }

    setSubmitting(true);
    try {
      await loginWithEmail(email.trim(), password);
    } catch {
      // Error surfaced via FinanceContext authError
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-light-background text-light-on-background">
      {/* Left Brand Panel (Desktop) */}
      <section className="hidden lg:flex lg:col-span-5 bg-light-primary text-light-on-primary p-12 flex-col justify-between relative overflow-hidden">
        <div className="flex items-center gap-gutter-sm relative z-10">
          <div className="w-10 h-10 rounded-md bg-emerald-green flex items-center justify-center text-light-on-primary shadow-sm">
            <span className="material-symbols-outlined text-[22px]">account_balance_wallet</span>
          </div>
          <div className="flex flex-col">
            <span className="font-headline text-headline-sm text-light-on-primary leading-tight">
              MoneyMate AI
            </span>
            <span className="font-label text-label-md text-light-inverse-primary">
              Student Finance
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-gutter-lg max-w-md relative z-10">
          <span className="inline-flex w-fit items-center gap-gutter-xs px-3 py-1 rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-md border border-light-inverse-primary/20">
            <span className="w-2 h-2 rounded-full bg-emerald-green" />
            Built for College Students
          </span>
          <h1 className="font-display text-display-lg text-light-on-primary text-balance tracking-tight">
            Your Money. Your Choices. Your Smarter Future.
          </h1>
          <p className="font-body text-body-lg text-light-inverse-primary text-pretty leading-relaxed">
            Track every rupee of your monthly allowance, stay ahead of campus spending, and ask AI before you buy.
          </p>

          <div className="grid grid-cols-2 gap-gutter-md pt-6 border-t border-light-tertiary">
            <div className="p-4 rounded-md bg-light-tertiary/50 flex flex-col gap-gutter-xs">
              <span className="font-headline text-headline-md text-light-on-primary tabular-nums">
                Private
              </span>
              <span className="font-body text-body-sm text-light-inverse-primary">
                Each account is strictly isolated to your UID
              </span>
            </div>
            <div className="p-4 rounded-md bg-light-tertiary/50 flex flex-col gap-gutter-xs">
              <span className="font-headline text-headline-md text-success-container tabular-nums">
                Real-Time
              </span>
              <span className="font-body text-body-sm text-light-inverse-primary">
                Synced securely with Firebase Cloud Firestore
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between pt-4 border-t border-light-tertiary relative z-10">
          <p className="font-body text-body-sm text-light-inverse-primary">
            Protected by Firebase Authentication
          </p>
          <span className="font-mono text-mono-sm text-success-container">256-bit TLS</span>
        </div>
      </section>

      {/* Right Authentication Panel */}
      <main className="lg:col-span-7 flex flex-col items-center justify-center p-6 sm:p-10 bg-light-background">
        <div className="w-full max-w-md flex flex-col gap-gutter-lg">
          {/* Mobile Brand Header */}
          <div className="flex lg:hidden items-center justify-center gap-gutter-sm">
            <div className="w-9 h-9 rounded bg-light-primary flex items-center justify-center text-light-on-primary">
              <span className="material-symbols-outlined text-[20px]">account_balance_wallet</span>
            </div>
            <span className="font-headline text-headline-sm text-light-primary">MoneyMate AI</span>
          </div>

          {/* Auth Card */}
          <article className="bg-light-surface rounded-md border border-light-outline-variant p-6 sm:p-8 shadow-[0_1px_3px_rgba(20,43,79,0.06),0_4px_12px_rgba(20,43,79,0.03)] flex flex-col gap-gutter-lg">
            {/* Mode Switcher */}
            {!isReset && (
              <div
                className="grid grid-cols-2 p-1 rounded bg-light-surface-container-low border border-light-outline-variant"
                role="tablist"
                aria-label="Authentication mode"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={!isSignup}
                  disabled={busy}
                  onClick={() => switchMode('login')}
                  className={
                    !isSignup
                      ? 'min-h-[44px] py-2 px-3 rounded-sm bg-light-surface text-light-primary font-label text-label-lg shadow-sm transition-colors duration-state-change whitespace-nowrap'
                      : 'min-h-[44px] py-2 px-3 rounded-sm text-light-on-surface-variant font-label text-label-lg hover:text-light-on-surface transition-colors duration-state-change whitespace-nowrap'
                  }
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={isSignup}
                  disabled={busy}
                  onClick={() => switchMode('signup')}
                  className={
                    isSignup
                      ? 'min-h-[44px] py-2 px-3 rounded-sm bg-light-surface text-light-primary font-label text-label-lg shadow-sm transition-colors duration-state-change whitespace-nowrap'
                      : 'min-h-[44px] py-2 px-3 rounded-sm text-light-on-surface-variant font-label text-label-lg hover:text-light-on-surface transition-colors duration-state-change whitespace-nowrap'
                  }
                >
                  Create Account
                </button>
              </div>
            )}

            <header className="flex flex-col gap-gutter-xs">
              {isReset && (
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="inline-flex items-center gap-1 w-fit font-label text-label-md text-light-primary hover:underline mb-1"
                >
                  <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                  <span>Back to Sign In</span>
                </button>
              )}
              <h2 className="font-headline text-headline-md text-light-on-surface">
                {isReset
                  ? 'Reset your password'
                  : isSignup
                    ? 'Create your student account'
                    : 'Welcome back'}
              </h2>
              <p className="font-body text-body-md text-light-on-surface-variant">
                {isReset
                  ? 'Enter your registered email address and we will send you a Firebase password reset link.'
                  : isSignup
                    ? 'Register with your email or Google account to start tracking your finances.'
                    : 'Sign in with your account to view your expenses, budgets, and AI insights.'}
              </p>
            </header>

            {displayedError && (
              <div
                role="alert"
                className="p-3.5 rounded bg-light-error-container text-light-on-error-container font-body text-body-sm flex items-start gap-gutter-sm"
              >
                <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">error</span>
                <span>{displayedError}</span>
              </div>
            )}

            {resetSuccessMessage && (
              <div
                role="status"
                className="p-3.5 rounded bg-success-container text-on-success-container font-body text-body-sm flex items-start gap-gutter-sm"
              >
                <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">
                  mark_email_read
                </span>
                <span>{resetSuccessMessage}</span>
              </div>
            )}

            {/* Google Sign-In */}
            {!isReset && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleGoogleSignIn}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-sm px-4 py-2.5 rounded bg-light-surface text-light-primary border border-light-outline-variant font-label text-label-lg hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary transition-colors duration-state-change disabled:opacity-60"
                >
                  {googleBusy ? (
                    <span className="material-symbols-outlined text-[20px] animate-spin">
                      progress_activity
                    </span>
                  ) : (
                    <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                      />
                    </svg>
                  )}
                  <span>{googleBusy ? 'Connecting to Google...' : 'Continue with Google'}</span>
                </button>

                <div className="relative flex items-center justify-center">
                  <div className="w-full border-t border-light-outline-variant" />
                  <span className="px-3 bg-light-surface font-body text-body-sm text-light-on-surface-variant whitespace-nowrap">
                    or with email
                  </span>
                </div>
              </>
            )}

            {/* Form */}
            <form className="flex flex-col gap-gutter-md" onSubmit={handleSubmit} noValidate>
              {isSignup && (
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">Full name</span>
                  <input
                    type="text"
                    autoComplete="name"
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (displayedError) {
                        setLocalError(null);
                        clearAuthError();
                      }
                    }}
                    maxLength={SCHEMA_LIMITS.DISPLAY_NAME_MAX}
                    placeholder="Enter your full name"
                    disabled={busy}
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
                  />
                </label>
              )}

              {/* Email */}
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">Email address</span>
                <div className="relative flex items-center">
                  <span
                    className="absolute left-3 text-light-on-surface-variant pointer-events-none flex items-center"
                    aria-hidden="true"
                  >
                    <span className="material-symbols-outlined text-[18px]">mail</span>
                  </span>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      if (displayedError) {
                        setLocalError(null);
                        clearAuthError();
                      }
                    }}
                    maxLength={SCHEMA_LIMITS.EMAIL_MAX}
                    placeholder="you@university.edu"
                    inputMode="email"
                    disabled={busy}
                    required
                    className="w-full pl-10 pr-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
                  />
                </div>
              </label>

              {/* Password */}
              {!isReset && (
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="password-input"
                      className="font-label text-label-md text-light-on-surface"
                    >
                      Password
                    </label>
                    {!isSignup && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => switchMode('reset')}
                        className="font-label text-label-md text-light-primary hover:text-light-secondary transition-colors duration-state-change"
                      >
                        Forgot password?
                      </button>
                    )}
                  </div>
                  <div className="relative flex items-center">
                    <span
                      className="absolute left-3 text-light-on-surface-variant pointer-events-none flex items-center"
                      aria-hidden="true"
                    >
                      <span className="material-symbols-outlined text-[18px]">lock</span>
                    </span>
                    <input
                      id="password-input"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={isSignup ? 'new-password' : 'current-password'}
                      value={password}
                      onChange={(e) => {
                        setPassword(e.target.value);
                        if (displayedError) {
                          setLocalError(null);
                          clearAuthError();
                        }
                      }}
                      placeholder={isSignup ? 'Minimum 6 characters' : 'Enter your password'}
                      disabled={busy}
                      required
                      className="w-full pl-10 pr-10 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
                    />
                    <button
                      type="button"
                      aria-label="Toggle password visibility"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 text-light-on-surface-variant hover:text-light-on-surface flex items-center"
                    >
                      <span className="material-symbols-outlined text-[18px]">
                        {showPassword ? 'visibility_off' : 'visibility'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {isSignup && (
                <>
                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface">
                      Confirm password
                    </span>
                    <div className="relative flex items-center">
                      <span
                        className="absolute left-3 text-light-on-surface-variant pointer-events-none flex items-center"
                        aria-hidden="true"
                      >
                        <span className="material-symbols-outlined text-[18px]">lock_reset</span>
                      </span>
                      <input
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (displayedError) {
                            setLocalError(null);
                            clearAuthError();
                          }
                        }}
                        placeholder="Re-enter your password"
                        disabled={busy}
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
                      />
                    </div>
                  </label>

                  <label className="flex flex-col gap-gutter-xs">
                    <span className="font-label text-label-md text-light-on-surface">
                      Monthly allowance (₹)
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={allowance}
                      onChange={(e) => setAllowance(e.target.value)}
                      placeholder="5000"
                      disabled={busy}
                      className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums placeholder:text-light-on-surface-variant focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
                    />
                  </label>
                </>
              )}

              <button
                type="submit"
                disabled={busy}
                className="w-full min-h-[44px] mt-2 inline-flex items-center justify-center gap-gutter-sm px-5 py-3 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-light-primary focus-visible:ring-offset-2 transition-colors duration-state-change shadow-sm disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <span className="material-symbols-outlined text-[18px] animate-spin">
                      progress_activity
                    </span>
                    <span>
                      {isReset
                        ? 'Sending reset link...'
                        : isSignup
                          ? 'Creating account...'
                          : 'Signing in...'}
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      {isReset
                        ? 'Send Password Reset Email'
                        : isSignup
                          ? 'Create Free Account'
                          : 'Sign In to MoneyMate AI'}
                    </span>
                    <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                      arrow_forward
                    </span>
                  </>
                )}
              </button>
            </form>

            {!isReset && (
              <footer className="text-center pt-2 border-t border-light-outline-variant">
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  {isSignup ? 'Already have an account?' : 'New to MoneyMate AI?'}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => switchMode(isSignup ? 'login' : 'signup')}
                    className="font-label text-label-md text-light-primary hover:underline ml-1"
                  >
                    {isSignup ? 'Sign in' : 'Create an account'}
                  </button>
                </p>
              </footer>
            )}
          </article>
        </div>
      </main>
    </div>
  );
};
