import React, { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FinanceProvider, useFinance } from './context/FinanceContext';
import { AppShell } from './components/AppShell';
import { LoginScreen } from './screens/LoginScreen';
import { DashboardScreen } from './screens/DashboardScreen';
import { ExpenseTrackerScreen } from './screens/ExpenseTrackerScreen';
import { BudgetPlannerScreen } from './screens/BudgetPlannerScreen';
import { AIAssistantScreen } from './screens/AIAssistantScreen';
import { SavingsGoalsScreen } from './screens/SavingsGoalsScreen';
import { SpendingAlertsScreen } from './screens/SpendingAlertsScreen';
import { PurchaseAdvisorScreen } from './screens/PurchaseAdvisorScreen';
import { PageId } from './types';

function FullScreenLoader({ message }: { message: string }) {
  return (
    <div className="min-h-screen bg-light-background flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-gutter-sm">
        <div className="w-11 h-11 rounded-md bg-light-primary text-light-on-primary flex items-center justify-center shadow-sm">
          <span className="material-symbols-outlined text-[24px] animate-spin">
            progress_activity
          </span>
        </div>
        <p className="font-label text-label-md text-light-on-surface-variant">{message}</p>
      </div>
    </div>
  );
}

function MoneyMateApp() {
  const { authReady, firebaseUser, profile, loadingData } = useFinance();
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [focusExpenseSignal, setFocusExpenseSignal] = useState(0);
  const [openSettingsSignal, setOpenSettingsSignal] = useState(0);
  const [pendingAiPrompt, setPendingAiPrompt] = useState<string | null>(null);

  // Reset navigation state when signing out so a subsequent user always lands on dashboard
  useEffect(() => {
    if (!firebaseUser) {
      setActivePage('dashboard');
      setPendingAiPrompt(null);
    }
  }, [firebaseUser]);

  const handleNavigate = (
    page: PageId,
    opts?: { focusAddExpense?: boolean; aiPrompt?: string },
  ) => {
    setActivePage(page);
    if (opts?.focusAddExpense) {
      setFocusExpenseSignal((n) => n + 1);
    }
    if (opts?.aiPrompt) {
      setPendingAiPrompt(opts.aiPrompt);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!authReady) {
    return <FullScreenLoader message="Verifying your session..." />;
  }

  // Strictly protect all application routes: unauthenticated users only see Login / Sign Up
  if (!firebaseUser) {
    return <LoginScreen />;
  }

  if (loadingData || !profile) {
    return <FullScreenLoader message="Loading your financial workspace..." />;
  }

  return (
    <AppShell
      activePage={activePage}
      onNavigate={(p) => handleNavigate(p)}
      openSettingsSignal={openSettingsSignal}
    >
      {activePage === 'dashboard' && (
        <DashboardScreen
          onNavigate={handleNavigate}
          onOpenSettings={() => setOpenSettingsSignal((n) => n + 1)}
        />
      )}
      {activePage === 'expenses' && (
        <ExpenseTrackerScreen focusFormSignal={focusExpenseSignal} />
      )}
      {activePage === 'budgets' && <BudgetPlannerScreen />}
      {activePage === 'assistant' && (
        <AIAssistantScreen
          pendingPrompt={pendingAiPrompt}
          onPromptConsumed={() => setPendingAiPrompt(null)}
        />
      )}
      {activePage === 'goals' && <SavingsGoalsScreen />}
      {activePage === 'alerts' && <SpendingAlertsScreen onNavigate={handleNavigate} />}
      {activePage === 'advisor' && <PurchaseAdvisorScreen />}
    </AppShell>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FinanceProvider>
        <MoneyMateApp />
      </FinanceProvider>
    </ErrorBoundary>
  );
}
