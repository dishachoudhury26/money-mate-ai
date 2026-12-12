import React, { useCallback, useEffect, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { PageId } from '../types';
import { formatINR, getInitials } from '../utils/formatters';

function parseRupeeInput(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return 0;
  return Number(cleaned);
}

interface AppShellProps {
  activePage: PageId;
  onNavigate: (page: PageId) => void;
  openSettingsSignal?: number;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  activePage,
  onNavigate,
  openSettingsSignal,
  children,
}) => {
  const {
    firebaseUser,
    profile,
    remainingBalance,
    unreadAlertCount,
    daysLeftInMonth,
    currentMonthLabel,
    updateProfile,
    signOut,
  } = useFinance();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const safeDisplayName = profile?.displayName || firebaseUser?.displayName || 'Student';
  const safeEmail = profile?.email || firebaseUser?.email || '';
  const safeProgram = profile?.program || 'Student';
  const safeAllowance = profile?.monthlyAllowance ?? 0;
  const safeSavings = profile?.monthlySavings ?? 0;

  // Settings form state
  const [editName, setEditName] = useState(safeDisplayName);
  const [editProgram, setEditProgram] = useState(safeProgram);
  const [editAllowance, setEditAllowance] = useState(String(safeAllowance));
  const [editSavings, setEditSavings] = useState(String(safeSavings));
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const providerId = firebaseUser?.providerData?.[0]?.providerId;
  const providerLabel =
    providerId === 'google.com' ? 'Google Account • Synced' : 'Email Account • Synced';

  const openSettings = useCallback(() => {
    setEditName(safeDisplayName);
    setEditProgram(safeProgram);
    setEditAllowance(String(safeAllowance));
    setEditSavings(String(safeSavings));
    setSettingsError(null);
    setAccountMenuOpen(false);
    setSidebarOpen(false);
    setSettingsOpen(true);
  }, [safeDisplayName, safeProgram, safeAllowance, safeSavings]);

  useEffect(() => {
    if (openSettingsSignal && openSettingsSignal > 0) {
      openSettings();
    }
  }, [openSettingsSignal, openSettings]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsError(null);

    const parsedAllowance = parseRupeeInput(editAllowance);
    const parsedSavings = parseRupeeInput(editSavings);

    if (!editName.trim()) {
      setSettingsError('Please enter your full name.');
      return;
    }
    if (!editProgram.trim()) {
      setSettingsError('Please enter your degree and semester.');
      return;
    }
    if (!Number.isFinite(parsedAllowance) || parsedAllowance < 0 || parsedAllowance > 10000000) {
      setSettingsError('Monthly allowance must be a valid number between ₹0 and ₹1,00,00,000.');
      return;
    }
    if (!Number.isFinite(parsedSavings) || parsedSavings < 0 || parsedSavings > 10000000) {
      setSettingsError('Monthly savings must be a valid number between ₹0 and ₹1,00,00,000.');
      return;
    }

    setSavingSettings(true);
    try {
      await updateProfile({
        displayName: editName.trim(),
        program: editProgram.trim(),
        monthlyAllowance: parsedAllowance,
        monthlySavings: parsedSavings,
      });
      setSettingsOpen(false);
    } catch (err) {
      setSettingsError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Unable to save settings right now. Please check your connection and try again.',
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    setAccountMenuOpen(false);
    try {
      await signOut();
    } finally {
      setSigningOut(false);
    }
  };

  const handleNavigate = (page: PageId) => {
    onNavigate(page);
    setSidebarOpen(false);
    setAccountMenuOpen(false);
  };

  const remainingPct =
    safeAllowance > 0
      ? Math.max(0, Math.min(100, Math.round((remainingBalance / safeAllowance) * 100)))
      : 0;

  const navLinkClass = (page: PageId) =>
    activePage === page
      ? 'flex items-center gap-gutter-sm px-3.5 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg shadow-[0_2px_6px_rgba(20,43,79,0.18)] whitespace-nowrap w-full text-left'
      : 'flex items-center gap-gutter-sm px-3.5 py-2.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary font-label text-label-lg transition-colors duration-state-change whitespace-nowrap w-full text-left';

  return (
    <div className="min-h-screen flex bg-light-background text-light-on-background">
      {/* Mobile Drawer Backdrop */}
      {sidebarOpen && (
        <div
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 bg-light-scrim/40 z-30 lg:hidden"
          aria-hidden="true"
        />
      )}

      {/* Persistent Left Sidebar */}
      <aside
        className={`fixed lg:static inset-y-0 left-0 z-40 w-64 min-h-screen bg-light-surface border-r border-light-outline-variant flex flex-col justify-between transform transition-transform duration-surface-enter ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="flex flex-col">
          {/* Brand Logo */}
          <div className="h-16 px-5 flex items-center justify-between border-b border-light-outline-variant">
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="flex items-center gap-gutter-sm text-left"
            >
              <div className="w-8 h-8 rounded bg-light-primary flex items-center justify-center text-light-on-primary shrink-0">
                <span className="material-symbols-outlined text-[18px]">account_balance_wallet</span>
              </div>
              <div className="flex flex-col">
                <span className="font-headline text-title-md text-light-primary leading-tight">
                  MoneyMate AI
                </span>
                <span className="font-label text-label-sm text-light-on-surface-variant">
                  Student Finance
                </span>
              </div>
            </button>
            <button
              type="button"
              onClick={() => setSidebarOpen(false)}
              aria-label="Close navigation menu"
              className="lg:hidden p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
            >
              <span className="material-symbols-outlined text-[20px]">close</span>
            </button>
          </div>

          {/* Primary Navigation */}
          <nav className="p-4 flex flex-col gap-gutter-md" aria-label="Primary Navigation">
            <div className="flex flex-col gap-gutter-xs">
              <span className="px-3 font-label text-label-md text-light-on-surface-variant uppercase tracking-wider">
                Overview
              </span>
              <button
                type="button"
                aria-current={activePage === 'dashboard' ? 'page' : undefined}
                onClick={() => handleNavigate('dashboard')}
                className={navLinkClass('dashboard')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'dashboard' ? 'material-symbols-filled' : ''
                  }`}
                >
                  dashboard
                </span>
                <span>Dashboard</span>
              </button>
              <button
                type="button"
                aria-current={activePage === 'expenses' ? 'page' : undefined}
                onClick={() => handleNavigate('expenses')}
                className={navLinkClass('expenses')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'expenses' ? 'material-symbols-filled' : ''
                  }`}
                >
                  receipt_long
                </span>
                <span>Expenses</span>
              </button>
              <button
                type="button"
                aria-current={activePage === 'budgets' ? 'page' : undefined}
                onClick={() => handleNavigate('budgets')}
                className={navLinkClass('budgets')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'budgets' ? 'material-symbols-filled' : ''
                  }`}
                >
                  pie_chart
                </span>
                <span>Budgets</span>
              </button>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <span className="px-3 font-label text-label-md text-light-on-surface-variant uppercase tracking-wider">
                Intelligence
              </span>
              <button
                type="button"
                aria-current={activePage === 'assistant' ? 'page' : undefined}
                onClick={() => handleNavigate('assistant')}
                className={navLinkClass('assistant')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'assistant' ? 'material-symbols-filled' : ''
                  }`}
                >
                  smart_toy
                </span>
                <span>AI Assistant</span>
              </button>
              <button
                type="button"
                aria-current={activePage === 'goals' ? 'page' : undefined}
                onClick={() => handleNavigate('goals')}
                className={navLinkClass('goals')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'goals' ? 'material-symbols-filled' : ''
                  }`}
                >
                  savings
                </span>
                <span>Savings Goals</span>
              </button>
              <button
                type="button"
                aria-current={activePage === 'alerts' ? 'page' : undefined}
                onClick={() => handleNavigate('alerts')}
                className={
                  activePage === 'alerts'
                    ? 'flex items-center justify-between px-3.5 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg shadow-[0_2px_6px_rgba(20,43,79,0.18)] whitespace-nowrap w-full text-left'
                    : 'flex items-center justify-between px-3.5 py-2.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary font-label text-label-lg transition-colors duration-state-change whitespace-nowrap w-full text-left'
                }
              >
                <span className="flex items-center gap-gutter-sm">
                  <span
                    className={`material-symbols-outlined text-[20px] ${
                      activePage === 'alerts' ? 'material-symbols-filled' : ''
                    }`}
                  >
                    notifications_active
                  </span>
                  <span>Spending Alerts</span>
                </span>
                {unreadAlertCount > 0 && (
                  <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-light-error text-light-on-error font-label text-label-md tabular-nums">
                    {unreadAlertCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                aria-current={activePage === 'advisor' ? 'page' : undefined}
                onClick={() => handleNavigate('advisor')}
                className={navLinkClass('advisor')}
              >
                <span
                  className={`material-symbols-outlined text-[20px] ${
                    activePage === 'advisor' ? 'material-symbols-filled' : ''
                  }`}
                >
                  shopping_bag
                </span>
                <span>Purchase Advisor</span>
              </button>
            </div>

            <div className="flex flex-col gap-gutter-xs">
              <span className="px-3 font-label text-label-md text-light-on-surface-variant uppercase tracking-wider">
                Account
              </span>
              <button
                type="button"
                onClick={openSettings}
                className="flex items-center gap-gutter-sm px-3.5 py-2.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary font-label text-label-lg transition-colors duration-state-change whitespace-nowrap w-full text-left"
              >
                <span className="material-symbols-outlined text-[20px]">settings</span>
                <span>Settings</span>
              </button>
            </div>
          </nav>
        </div>

        {/* Sidebar Footer: Allowance Health */}
        <div className="p-4 border-t border-light-outline-variant">
          <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-label text-label-md text-light-primary">Allowance Health</span>
              <span
                className={`font-label text-label-md tabular-nums whitespace-nowrap ${
                  remainingBalance < 0 ? 'text-light-error' : 'text-light-secondary'
                }`}
              >
                {formatINR(remainingBalance)} left
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-state-change ${
                  remainingBalance < 0
                    ? 'bg-light-error'
                    : remainingPct < 20
                      ? 'bg-warning'
                      : 'bg-emerald-green'
                }`}
                style={{ width: `${remainingPct}%` }}
              />
            </div>
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {remainingPct}% remaining • {daysLeftInMonth} {daysLeftInMonth === 1 ? 'day' : 'days'} left
            </span>
          </div>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Top Navigation Bar */}
        <header className="sticky top-0 z-20 h-16 bg-light-surface border-b border-light-outline-variant px-4 sm:px-6 flex items-center justify-between gap-gutter-md">
          <div className="flex items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
            >
              <span className="material-symbols-outlined text-[22px]">menu</span>
            </button>
            <button
              type="button"
              onClick={() => handleNavigate('dashboard')}
              className="flex lg:hidden items-center gap-gutter-xs"
            >
              <div className="w-7 h-7 rounded bg-light-primary flex items-center justify-center text-light-on-primary">
                <span className="material-symbols-outlined text-[16px]">account_balance_wallet</span>
              </div>
              <span className="font-headline text-title-md text-light-primary">MoneyMate AI</span>
            </button>
            <div className="hidden sm:flex items-center gap-gutter-xs px-3 py-1.5 rounded-full bg-light-surface-container-low border border-light-outline-variant text-light-on-surface">
              <span className="material-symbols-outlined text-[16px] text-light-primary">
                calendar_today
              </span>
              <span className="font-label text-label-md">{currentMonthLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-gutter-sm sm:gap-gutter-md">
            <button
              type="button"
              onClick={() => handleNavigate('alerts')}
              aria-label={`Notifications (${unreadAlertCount} unread)`}
              className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-light-surface text-light-on-surface-variant border border-light-outline-variant hover:bg-light-surface-container-low hover:text-light-primary transition-colors duration-state-change"
            >
              <span className="material-symbols-outlined text-[20px]">notifications</span>
              {unreadAlertCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-light-error text-light-on-error font-label text-label-sm flex items-center justify-center tabular-nums">
                  {unreadAlertCount}
                </span>
              )}
            </button>

            <div className="relative flex items-center gap-gutter-sm pl-2 border-l border-light-outline-variant">
              <button
                type="button"
                onClick={() => setAccountMenuOpen((v) => !v)}
                className="flex items-center gap-gutter-sm text-left rounded p-1 hover:bg-light-surface-container-low transition-colors duration-state-change"
                aria-label="Account menu"
                aria-expanded={accountMenuOpen}
              >
                <div className="w-9 h-9 rounded-full bg-light-primary text-light-on-primary font-label text-label-md flex items-center justify-center shrink-0">
                  {getInitials(safeDisplayName)}
                </div>
                <div className="hidden md:flex flex-col">
                  <span className="font-label text-label-md text-light-on-surface leading-tight">
                    {safeDisplayName}
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant leading-tight">
                    {safeProgram}
                  </span>
                </div>
                <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant">
                  expand_more
                </span>
              </button>

              {accountMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-20"
                    onClick={() => setAccountMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 top-12 z-30 w-64 bg-light-surface rounded-md border border-light-outline-variant shadow-[0_6px_24px_rgba(20,43,79,0.12)] py-2 flex flex-col">
                    <div className="px-4 py-2 border-b border-light-outline-variant">
                      <p className="font-label text-label-md text-light-on-surface truncate">
                        {safeDisplayName}
                      </p>
                      <p className="font-body text-body-sm text-light-on-surface-variant truncate">
                        {safeEmail}
                      </p>
                      <p className="font-label text-label-sm text-light-secondary mt-1">
                        {providerLabel}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={openSettings}
                      className="px-4 py-2.5 text-left font-label text-label-md text-light-on-surface hover:bg-light-surface-container-low flex items-center gap-gutter-sm"
                    >
                      <span className="material-symbols-outlined text-[18px]">settings</span>
                      <span>Allowance &amp; Settings</span>
                    </button>
                    <button
                      type="button"
                      disabled={signingOut}
                      onClick={handleSignOut}
                      className="px-4 py-2.5 text-left font-label text-label-md text-light-error hover:bg-light-error-container/40 flex items-center gap-gutter-sm disabled:opacity-60"
                    >
                      <span className="material-symbols-outlined text-[18px]">logout</span>
                      <span>{signingOut ? 'Signing out...' : 'Sign Out'}</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        {/* Main Content */}
        {children}
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-light-surface/95 backdrop-blur border-t border-light-outline-variant px-2 py-1.5 flex items-center justify-around shadow-[0_-2px_10px_rgba(20,43,79,0.06)]"
      >
        <button
          type="button"
          onClick={() => handleNavigate('dashboard')}
          aria-current={activePage === 'dashboard' ? 'page' : undefined}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded font-label text-label-sm ${
            activePage === 'dashboard'
              ? 'text-light-primary'
              : 'text-light-on-surface-variant hover:text-light-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">dashboard</span>
          <span>Home</span>
        </button>
        <button
          type="button"
          onClick={() => handleNavigate('expenses')}
          aria-current={activePage === 'expenses' ? 'page' : undefined}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded font-label text-label-sm ${
            activePage === 'expenses'
              ? 'text-light-primary'
              : 'text-light-on-surface-variant hover:text-light-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">receipt_long</span>
          <span>Expenses</span>
        </button>
        <button
          type="button"
          onClick={() => handleNavigate('budgets')}
          aria-current={activePage === 'budgets' ? 'page' : undefined}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded font-label text-label-sm ${
            activePage === 'budgets'
              ? 'text-light-primary'
              : 'text-light-on-surface-variant hover:text-light-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">pie_chart</span>
          <span>Budgets</span>
        </button>
        <button
          type="button"
          onClick={() => handleNavigate('assistant')}
          aria-current={activePage === 'assistant' ? 'page' : undefined}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded font-label text-label-sm ${
            activePage === 'assistant'
              ? 'text-light-primary'
              : 'text-light-on-surface-variant hover:text-light-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
          <span>AI Chat</span>
        </button>
        <button
          type="button"
          onClick={() => setSidebarOpen(true)}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 px-3 py-1 rounded font-label text-label-sm ${
            activePage === 'goals' || activePage === 'alerts' || activePage === 'advisor'
              ? 'text-light-primary'
              : 'text-light-on-surface-variant hover:text-light-primary'
          }`}
        >
          <span className="material-symbols-outlined text-[20px]">menu</span>
          <span>More</span>
        </button>
      </nav>

      {/* Settings Modal */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !savingSettings && setSettingsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="settings-modal-title"
        >
          <div
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-md p-6 flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="settings-modal-title"
                  className="font-headline text-headline-sm text-light-on-surface"
                >
                  Account &amp; Allowance Settings
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Update your student profile and monthly allowance.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close settings"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {settingsError && (
              <div
                role="alert"
                className="p-3 rounded bg-light-error-container border border-light-error/30 text-light-on-error-container font-body text-body-sm flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[18px] text-light-error shrink-0">
                  error
                </span>
                <span>{settingsError}</span>
              </div>
            )}

            <form onSubmit={handleSaveSettings} className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">Full name</span>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  maxLength={80}
                  required
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">
                  Degree &amp; Semester
                </span>
                <input
                  type="text"
                  value={editProgram}
                  onChange={(e) => setEditProgram(e.target.value)}
                  maxLength={60}
                  required
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Monthly allowance (₹)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editAllowance}
                    onChange={(e) => setEditAllowance(e.target.value)}
                    placeholder="5000"
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Monthly savings (₹)
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editSavings}
                    onChange={(e) => setEditSavings(e.target.value)}
                    placeholder="0"
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setSettingsOpen(false)}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSettings}
                  className="px-5 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary transition-colors duration-state-change disabled:opacity-60"
                >
                  {savingSettings ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
