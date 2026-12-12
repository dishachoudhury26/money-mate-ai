import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { apiRequest, clearAuthTokens, setAuthTokens } from '../lib/session';
import {
  AuthUser,
  CategoryBudgetMap,
  ChatMessage,
  EXPENSE_CATEGORIES,
  Expense,
  ExpenseCategory,
  FinancialSnapshot,
  MonthlyBudget,
  MonthlyBudgetWriteInput,
  PAYMENT_METHODS,
  PaymentMethod,
  SavingsGoal,
  SCHEMA_LIMITS,
  SpendingAlert,
  UserProfile,
} from '../types';
import { formatAuthError } from '../utils/authErrors';
import {
  computeMonthlyBudgetMetrics,
  createEmptyCategoryBudgets,
  formatMonthYearLabel,
  getCurrentMonthYear,
  roundCurrency,
  sumCategoryBudgets,
} from '../utils/budgetAnalytics';
import {
  formatDateShort,
  formatINR,
  getCurrentMonthLabel,
  getCurrentYearMonth,
  getDaysLeftInCurrentMonth,
  getTodayIsoDate,
  isValidCalendarDate,
} from '../utils/formatters';

interface RegistrationInput {
  fullName: string;
  email: string;
  password: string;
  monthlyAllowance: number;
  program?: string;
}

export interface RegistrationResult {
  requiresConfirmation?: boolean;
  message?: string;
}

export interface ExpenseWriteInput {
  title: string;
  amount: number;
  category: ExpenseCategory;
  date: string;
  paymentMethod: PaymentMethod;
  description?: string;
}

interface AuthSessionResponse {
  requiresConfirmation?: boolean;
  message?: string;
  user?: AuthUser;
  session?: {
    accessToken: string;
    refreshToken?: string;
  };
  profile?: UserProfile;
}

interface WorkspaceResponse {
  profile: UserProfile;
  expenses: Expense[];
  monthlyBudgets: MonthlyBudget[];
  goals: SavingsGoal[];
  messages: ChatMessage[];
}

interface FinanceContextValue {
  authReady: boolean;
  authUser: AuthUser | null;
  profile: UserProfile | null;
  expenses: Expense[];
  currentMonthExpenses: Expense[];
  monthlyBudgets: MonthlyBudget[];
  currentMonthBudget: MonthlyBudget | null;
  budgetsLoading: boolean;
  budgetsError: string | null;
  goals: SavingsGoal[];
  messages: ChatMessage[];
  alerts: SpendingAlert[];
  unreadAlertCount: number;
  totalExpenses: number;
  allTimeExpensesTotal: number;
  remainingBalance: number;
  totalBudgetLimit: number;
  totalGoalsSaved: number;
  totalGoalsTarget: number;
  categoryTotals: Record<string, number>;
  daysLeftInMonth: number;
  currentMonthLabel: string;
  snapshot: FinancialSnapshot;
  loadingData: boolean;
  authError: string | null;
  clearAuthError: () => void;
  registerWithEmail: (input: RegistrationInput) => Promise<RegistrationResult | void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  resetPassword: (email: string) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfile: (
    patch: Partial<Pick<UserProfile, 'displayName' | 'program' | 'monthlyAllowance' | 'monthlySavings'>>,
  ) => Promise<void>;
  addExpense: (input: ExpenseWriteInput) => Promise<string>;
  updateExpense: (id: string, input: ExpenseWriteInput) => Promise<void>;
  deleteExpense: (id: string) => Promise<void>;
  createMonthlyBudget: (input: MonthlyBudgetWriteInput) => Promise<string>;
  updateMonthlyBudget: (
    id: string,
    input: { totalBudget: number; categoryBudgets: CategoryBudgetMap },
  ) => Promise<void>;
  updateCategoryBudgetLimit: (
    id: string,
    category: ExpenseCategory,
    limit: number,
    autoIncreaseTotal?: boolean,
  ) => Promise<void>;
  deleteMonthlyBudget: (id: string) => Promise<void>;
  addGoal: (input: {
    name: string;
    targetAmount: number;
    savedAmount: number;
    targetDate: string;
    icon?: string;
  }) => Promise<void>;
  contributeToGoal: (id: string, amount: number) => Promise<void>;
  deleteGoal: (id: string) => Promise<void>;
  markAllAlertsRead: () => Promise<void>;
  addChatMessage: (role: 'user' | 'assistant', content: string) => Promise<void>;
  clearChatMessages: () => Promise<void>;
}

const FinanceContext = createContext<FinanceContextValue | null>(null);

function sortExpenses(list: Expense[]): Expense[] {
  return [...list].sort((a, b) => {
    const dateCmp = b.date.localeCompare(a.date);
    if (dateCmp !== 0) return dateCmp;
    return b.createdAtMs - a.createdAtMs;
  });
}

function sortBudgets(list: MonthlyBudget[]): MonthlyBudget[] {
  return [...list].sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
}

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady] = useState(true);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [budgetsLoading, setBudgetsLoading] = useState(false);
  const [budgetsError, setBudgetsError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [monthlyBudgets, setMonthlyBudgets] = useState<MonthlyBudget[]>([]);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const loadWorkspace = useCallback(async () => {
    setLoadingData(true);
    setBudgetsLoading(true);
    setBudgetsError(null);
    try {
      const data = await apiRequest<WorkspaceResponse>('/api/workspace', {
        fallbackError: 'Unable to load your Supabase workspace.',
      });
      setProfile(data.profile);
      setExpenses(sortExpenses(data.expenses || []));
      setMonthlyBudgets(sortBudgets(data.monthlyBudgets || []));
      setGoals(data.goals || []);
      setMessages(data.messages || []);
    } catch (err) {
      const msg = formatAuthError(err);
      setBudgetsError(msg);
      throw new Error(msg);
    } finally {
      setLoadingData(false);
      setBudgetsLoading(false);
    }
  }, []);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const registerWithEmail = useCallback(
    async (input: RegistrationInput): Promise<RegistrationResult | void> => {
      setAuthError(null);
      const cleanName = input.fullName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
      const cleanEmail = input.email.trim();
      const cleanAllowance = Math.max(0, Math.min(10000000, Number(input.monthlyAllowance) || 0));
      const cleanProgram = (input.program?.trim() || 'Student').slice(0, SCHEMA_LIMITS.PROGRAM_MAX);

      if (!cleanName) {
        const msg = 'Please enter your full name.';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (!cleanEmail) {
        const msg = 'Please enter your email address.';
        setAuthError(msg);
        throw new Error(msg);
      }
      if (input.password.length < 6) {
        const msg = 'Password must be at least 6 characters long.';
        setAuthError(msg);
        throw new Error(msg);
      }

      try {
        const resp = await apiRequest<AuthSessionResponse>('/api/auth/signup', {
          method: 'POST',
          requireAuth: false,
          body: {
            fullName: cleanName,
            email: cleanEmail,
            password: input.password,
            monthlyAllowance: cleanAllowance,
            program: cleanProgram,
          },
          fallbackError: 'Unable to create your account.',
        });

        if (resp.requiresConfirmation) {
          return {
            requiresConfirmation: true,
            message: resp.message,
          };
        }

        if (!resp.session?.accessToken || !resp.user) {
          throw new Error('Account created, but no active session was returned.');
        }

        setAuthTokens({
          accessToken: resp.session.accessToken,
          refreshToken: resp.session.refreshToken ?? null,
        });
        setAuthUser(resp.user);
        if (resp.profile) {
          setProfile(resp.profile);
        }
        await loadWorkspace();
      } catch (err) {
        clearAuthTokens();
        setAuthUser(null);
        const msg = formatAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [loadWorkspace],
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      setAuthError(null);
      const cleanEmail = email.trim();
      if (!cleanEmail || !password) {
        const msg = 'Please enter both your email address and password.';
        setAuthError(msg);
        throw new Error(msg);
      }

      try {
        const resp = await apiRequest<AuthSessionResponse>('/api/auth/login', {
          method: 'POST',
          requireAuth: false,
          body: { email: cleanEmail, password },
          fallbackError: 'Unable to sign in.',
        });

        if (!resp.session?.accessToken || !resp.user) {
          throw new Error('Unable to start your session. Please try again.');
        }

        setAuthTokens({
          accessToken: resp.session.accessToken,
          refreshToken: resp.session.refreshToken ?? null,
        });
        setAuthUser(resp.user);
        if (resp.profile) {
          setProfile(resp.profile);
        }
        await loadWorkspace();
      } catch (err) {
        clearAuthTokens();
        setAuthUser(null);
        const msg = formatAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [loadWorkspace],
  );

  const resetPassword = useCallback(async (email: string) => {
    setAuthError(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      const msg = 'Please enter your email address to receive a password reset link.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await apiRequest<{ ok: boolean }>('/api/auth/reset-password', {
        method: 'POST',
        requireAuth: false,
        body: { email: cleanEmail },
        fallbackError: 'Unable to send password reset email.',
      });
    } catch (err) {
      const msg = formatAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore network errors during sign-out cleanup
    }
    clearAuthTokens();
    setAuthUser(null);
    setProfile(null);
    setExpenses([]);
    setMonthlyBudgets([]);
    setBudgetsLoading(false);
    setBudgetsError(null);
    setGoals([]);
    setMessages([]);
  }, []);

  const uid = authUser?.uid ?? null;

  const updateProfile = useCallback(
    async (
      patch: Partial<Pick<UserProfile, 'displayName' | 'program' | 'monthlyAllowance' | 'monthlySavings'>>,
    ) => {
      if (!uid) {
        throw new Error('You must be signed in to update your profile.');
      }
      const sanitized: Partial<UserProfile> = {};
      if (patch.displayName !== undefined) {
        const trimmedName = patch.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        if (!trimmedName) {
          throw new Error('Full name is required.');
        }
        sanitized.displayName = trimmedName;
      }
      if (patch.program !== undefined) {
        const trimmedProgram = patch.program.trim().slice(0, SCHEMA_LIMITS.PROGRAM_MAX);
        if (!trimmedProgram) {
          throw new Error('Degree & Semester is required.');
        }
        sanitized.program = trimmedProgram;
      }
      if (patch.monthlyAllowance !== undefined) {
        const allowance = roundCurrency(Number(patch.monthlyAllowance));
        if (!Number.isFinite(allowance) || allowance < 0 || allowance > 10000000) {
          throw new Error('Monthly allowance must be between ₹0 and ₹1,00,00,000.');
        }
        sanitized.monthlyAllowance = allowance;
      }
      if (patch.monthlySavings !== undefined) {
        const savings = roundCurrency(Number(patch.monthlySavings));
        if (!Number.isFinite(savings) || savings < 0 || savings > 10000000) {
          throw new Error('Monthly savings must be between ₹0 and ₹1,00,00,000.');
        }
        sanitized.monthlySavings = savings;
      }

      const data = await apiRequest<{ profile: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: sanitized,
        fallbackError: 'Unable to update your profile.',
      });
      setProfile(data.profile);
      setAuthUser((prev) =>
        prev ? { ...prev, displayName: data.profile.displayName } : prev,
      );
    },
    [uid],
  );

  const validateAndSanitizeExpense = useCallback((input: ExpenseWriteInput) => {
    const cleanTitle = input.title.trim().slice(0, SCHEMA_LIMITS.EXPENSE_TITLE_MAX);
    if (!cleanTitle) {
      throw new Error('Expense title is required.');
    }

    const numericAmount = Number(input.amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      throw new Error('Amount must be greater than ₹0.');
    }
    if (numericAmount > 10000000) {
      throw new Error('Amount cannot exceed ₹1,00,00,000.');
    }
    const cleanAmount = Math.round(numericAmount * 100) / 100;

    if (!EXPENSE_CATEGORIES.includes(input.category)) {
      throw new Error('Please choose a valid expense category.');
    }

    if (!isValidCalendarDate(input.date)) {
      throw new Error('Please enter a valid expense date.');
    }

    if (!PAYMENT_METHODS.includes(input.paymentMethod)) {
      throw new Error('Please choose a valid payment method.');
    }

    const cleanDescription = (input.description ?? '').trim().slice(0, SCHEMA_LIMITS.EXPENSE_DESC_MAX);

    return {
      title: cleanTitle,
      description: cleanDescription,
      category: input.category,
      amount: cleanAmount,
      date: input.date,
      paymentMethod: input.paymentMethod,
    };
  }, []);

  const addExpense = useCallback(
    async (input: ExpenseWriteInput): Promise<string> => {
      if (!uid) {
        throw new Error('You must be signed in to add an expense.');
      }
      const clean = validateAndSanitizeExpense(input);
      const data = await apiRequest<{ expense: Expense }>('/api/expenses', {
        method: 'POST',
        body: clean,
        fallbackError: 'Unable to save expense.',
      });
      setExpenses((prev) => sortExpenses([data.expense, ...prev]));
      setProfile((prev) => (prev ? { ...prev, alertsMarkedRead: false } : prev));
      return data.expense.id;
    },
    [uid, validateAndSanitizeExpense],
  );

  const updateExpense = useCallback(
    async (id: string, input: ExpenseWriteInput): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to update an expense.');
      }
      const clean = validateAndSanitizeExpense(input);
      const data = await apiRequest<{ expense: Expense }>(`/api/expenses/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: clean,
        fallbackError: 'Unable to update expense.',
      });
      setExpenses((prev) => sortExpenses(prev.map((e) => (e.id === id ? data.expense : e))));
      setProfile((prev) => (prev ? { ...prev, alertsMarkedRead: false } : prev));
    },
    [uid, validateAndSanitizeExpense],
  );

  const deleteExpense = useCallback(
    async (id: string): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to delete an expense.');
      }
      await apiRequest<{ ok: boolean }>(`/api/expenses/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        fallbackError: 'Unable to delete expense.',
      });
      setExpenses((prev) => prev.filter((e) => e.id !== id));
    },
    [uid],
  );

  const validateBudgetPayload = useCallback(
    (input: { totalBudget: number; categoryBudgets: CategoryBudgetMap }) => {
      const totalBudget = roundCurrency(Number(input.totalBudget));
      if (!Number.isFinite(totalBudget) || totalBudget <= 0) {
        throw new Error('Total monthly budget must be greater than ₹0.');
      }
      if (totalBudget > 10000000) {
        throw new Error('Total monthly budget cannot exceed ₹1,00,00,000.');
      }

      const cleanCategories = createEmptyCategoryBudgets();
      for (const cat of EXPENSE_CATEGORIES) {
        const raw = Number(input.categoryBudgets[cat]);
        if (!Number.isFinite(raw) || raw < 0) {
          throw new Error(`${cat} budget must be ₹0 or greater.`);
        }
        if (raw > 10000000) {
          throw new Error(`${cat} budget cannot exceed ₹1,00,00,000.`);
        }
        cleanCategories[cat] = roundCurrency(raw);
      }

      const allocated = sumCategoryBudgets(cleanCategories);
      if (allocated <= 0) {
        throw new Error(
          'Please allocate at least ₹1 across your categories before saving so category budgets are not saved as ₹0.',
        );
      }
      if (allocated > totalBudget) {
        throw new Error(
          `Category allocations (${formatINR(allocated)}) exceed your total monthly budget (${formatINR(totalBudget)}) by ${formatINR(allocated - totalBudget)}.`,
        );
      }

      return { totalBudget, categoryBudgets: cleanCategories };
    },
    [],
  );

  const createMonthlyBudget = useCallback(
    async (input: MonthlyBudgetWriteInput): Promise<string> => {
      if (!uid) {
        throw new Error('You must be signed in to create a monthly budget.');
      }
      const month = Number(input.month);
      const year = Number(input.year);
      if (!Number.isInteger(month) || month < 1 || month > 12) {
        throw new Error('Please choose a valid month (January–December).');
      }
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        throw new Error('Please choose a valid year between 2000 and 2100.');
      }

      const clean = validateBudgetPayload({
        totalBudget: input.totalBudget,
        categoryBudgets: input.categoryBudgets,
      });

      const existingLocal = monthlyBudgets.find((b) => b.year === year && b.month === month);
      if (existingLocal) {
        throw new Error(
          `A budget for ${formatMonthYearLabel(year, month)} already exists. Edit the existing budget instead of creating a duplicate.`,
        );
      }

      const data = await apiRequest<{ budget: MonthlyBudget }>('/api/budgets', {
        method: 'POST',
        body: {
          month,
          year,
          totalBudget: clean.totalBudget,
          categoryBudgets: clean.categoryBudgets,
        },
        fallbackError: 'Unable to create monthly budget.',
      });
      setMonthlyBudgets((prev) => sortBudgets([data.budget, ...prev.filter((b) => b.id !== data.budget.id)]));
      setProfile((prev) => (prev ? { ...prev, alertsMarkedRead: false } : prev));
      return data.budget.id;
    },
    [uid, validateBudgetPayload, monthlyBudgets],
  );

  const updateMonthlyBudget = useCallback(
    async (
      id: string,
      input: { totalBudget: number; categoryBudgets: CategoryBudgetMap },
    ): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to update a budget.');
      }
      const clean = validateBudgetPayload(input);
      const data = await apiRequest<{ budget: MonthlyBudget }>(`/api/budgets/${encodeURIComponent(id)}`, {
        method: 'PUT',
        body: clean,
        fallbackError: 'Unable to update monthly budget.',
      });
      setMonthlyBudgets((prev) => sortBudgets(prev.map((b) => (b.id === id ? data.budget : b))));
      setProfile((prev) => (prev ? { ...prev, alertsMarkedRead: false } : prev));
    },
    [uid, validateBudgetPayload],
  );

  const updateCategoryBudgetLimit = useCallback(
    async (
      id: string,
      category: ExpenseCategory,
      limitAmount: number,
      autoIncreaseTotal = false,
    ): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to update category budgets.');
      }
      if (!EXPENSE_CATEGORIES.includes(category)) {
        throw new Error('Invalid expense category.');
      }
      const numericLimit = roundCurrency(Number(limitAmount));
      if (!Number.isFinite(numericLimit) || numericLimit < 0) {
        throw new Error(`${category} budget must be ₹0 or greater.`);
      }
      if (numericLimit > 10000000) {
        throw new Error(`${category} budget cannot exceed ₹1,00,00,000.`);
      }

      const data = await apiRequest<{ budget: MonthlyBudget }>(
        `/api/budgets/${encodeURIComponent(id)}/category`,
        {
          method: 'PATCH',
          body: {
            category,
            limit: numericLimit,
            autoIncreaseTotal,
          },
          fallbackError: 'Unable to update category budget limit.',
        },
      );
      setMonthlyBudgets((prev) => sortBudgets(prev.map((b) => (b.id === id ? data.budget : b))));
      setProfile((prev) => (prev ? { ...prev, alertsMarkedRead: false } : prev));
    },
    [uid],
  );

  const deleteMonthlyBudget = useCallback(
    async (id: string): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to delete a budget.');
      }
      await apiRequest<{ ok: boolean }>(`/api/budgets/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        fallbackError: 'Unable to delete monthly budget.',
      });
      setMonthlyBudgets((prev) => prev.filter((b) => b.id !== id));
    },
    [uid],
  );

  const addGoal = useCallback(
    async (input: {
      name: string;
      targetAmount: number;
      savedAmount: number;
      targetDate: string;
      icon?: string;
    }) => {
      if (!uid) {
        throw new Error('You must be signed in to add a savings goal.');
      }
      const cleanName = input.name.trim().slice(0, SCHEMA_LIMITS.GOAL_NAME_MAX);
      if (!cleanName) {
        throw new Error('Goal name is required.');
      }
      const cleanTarget = roundCurrency(Number(input.targetAmount));
      if (!Number.isFinite(cleanTarget) || cleanTarget <= 0 || cleanTarget > 100000000) {
        throw new Error('Target amount must be between ₹1 and ₹10,00,00,000.');
      }
      const cleanSaved = roundCurrency(Number(input.savedAmount));
      if (!Number.isFinite(cleanSaved) || cleanSaved < 0 || cleanSaved > 100000000) {
        throw new Error('Already saved amount must be ₹0 or greater.');
      }
      if (!isValidCalendarDate(input.targetDate)) {
        throw new Error('Please choose a valid target date.');
      }
      const cleanIcon = (input.icon || 'savings').slice(0, SCHEMA_LIMITS.ICON_MAX);

      const data = await apiRequest<{ goal: SavingsGoal }>('/api/goals', {
        method: 'POST',
        body: {
          name: cleanName,
          targetAmount: cleanTarget,
          savedAmount: cleanSaved,
          targetDate: input.targetDate,
          icon: cleanIcon,
        },
        fallbackError: 'Unable to save savings goal.',
      });
      setGoals((prev) => [...prev, data.goal]);
    },
    [uid],
  );

  const contributeToGoal = useCallback(
    async (id: string, amount: number) => {
      if (!uid) {
        throw new Error('You must be signed in to contribute to a savings goal.');
      }
      const addAmt = roundCurrency(Number(amount));
      if (!Number.isFinite(addAmt) || addAmt <= 0 || addAmt > 10000000) {
        throw new Error('Contribution amount must be between ₹1 and ₹1,00,00,000.');
      }

      const data = await apiRequest<{ goal: SavingsGoal; profile: UserProfile }>(
        `/api/goals/${encodeURIComponent(id)}/contribute`,
        {
          method: 'POST',
          body: { amount: addAmt },
          fallbackError: 'Unable to contribute to savings goal.',
        },
      );
      setGoals((prev) => prev.map((g) => (g.id === id ? data.goal : g)));
      if (data.profile) {
        setProfile(data.profile);
      }
    },
    [uid],
  );

  const deleteGoal = useCallback(
    async (id: string) => {
      if (!uid) {
        throw new Error('You must be signed in to delete a savings goal.');
      }
      await apiRequest<{ ok: boolean }>(`/api/goals/${encodeURIComponent(id)}`, {
        method: 'DELETE',
        fallbackError: 'Unable to delete savings goal.',
      });
      setGoals((prev) => prev.filter((g) => g.id !== id));
    },
    [uid],
  );

  const markAllAlertsRead = useCallback(async () => {
    if (!uid) return;
    try {
      const data = await apiRequest<{ profile: UserProfile }>('/api/profile', {
        method: 'PATCH',
        body: { alertsMarkedRead: true },
        fallbackError: 'Unable to mark alerts as read.',
      });
      setProfile(data.profile);
    } catch {
      // Non-blocking fallback
    }
  }, [uid]);

  const addChatMessage = useCallback(
    async (role: 'user' | 'assistant', content: string) => {
      if (!uid) return;
      const clean = content.trim().slice(0, SCHEMA_LIMITS.CHAT_CONTENT_MAX);
      if (!clean) return;

      const data = await apiRequest<{ message: ChatMessage }>('/api/chat', {
        method: 'POST',
        body: { role, content: clean },
        fallbackError: 'Unable to save chat message.',
      });
      setMessages((prev) => [...prev, data.message]);
    },
    [uid],
  );

  const clearChatMessages = useCallback(async () => {
    if (!uid || messages.length === 0) return;
    await apiRequest<{ ok: boolean }>('/api/chat', {
      method: 'DELETE',
      fallbackError: 'Unable to clear chat history.',
    });
    setMessages([]);
  }, [uid, messages.length]);

  const daysLeftInMonth = useMemo(() => getDaysLeftInCurrentMonth(), []);
  const currentMonthLabel = useMemo(() => getCurrentMonthLabel(), []);
  const currentYearMonth = useMemo(() => getCurrentYearMonth(), []);
  const todayFormatted = useMemo(() => formatDateShort(getTodayIsoDate()), []);

  const currentMonthExpenses = useMemo(
    () => expenses.filter((e) => e.date.startsWith(currentYearMonth)),
    [expenses, currentYearMonth],
  );

  const totalExpenses = useMemo(
    () => roundCurrency(currentMonthExpenses.reduce((sum, e) => sum + e.amount, 0)),
    [currentMonthExpenses],
  );

  const allTimeExpensesTotal = useMemo(
    () => roundCurrency(expenses.reduce((sum, e) => sum + e.amount, 0)),
    [expenses],
  );

  const monthlyAllowance = profile?.monthlyAllowance ?? 0;
  const monthlySavings = profile?.monthlySavings ?? 0;

  const remainingBalance = useMemo(
    () => roundCurrency(monthlyAllowance - totalExpenses),
    [monthlyAllowance, totalExpenses],
  );

  const currentMonthYear = useMemo(() => getCurrentMonthYear(), []);

  const currentMonthBudget = useMemo(
    () =>
      monthlyBudgets.find(
        (b) => b.year === currentMonthYear.year && b.month === currentMonthYear.month,
      ) ?? null,
    [monthlyBudgets, currentMonthYear],
  );

  const totalBudgetLimit = useMemo(
    () => currentMonthBudget?.totalBudget ?? 0,
    [currentMonthBudget],
  );

  const totalGoalsSaved = useMemo(
    () => roundCurrency(goals.reduce((sum, g) => sum + g.savedAmount, 0)),
    [goals],
  );

  const totalGoalsTarget = useMemo(
    () => roundCurrency(goals.reduce((sum, g) => sum + g.targetAmount, 0)),
    [goals],
  );

  const categoryTotals = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of currentMonthExpenses) {
      map[e.category] = roundCurrency((map[e.category] || 0) + e.amount);
    }
    return map;
  }, [currentMonthExpenses]);

  // Dynamically derive live deduplicated spending alerts strictly from the authenticated user's real data
  const alerts = useMemo<SpendingAlert[]>(() => {
    const list: SpendingAlert[] = [];

    if (currentMonthBudget) {
      const budgetMetrics = computeMonthlyBudgetMetrics(currentMonthBudget, expenses);
      for (const w of budgetMetrics.warnings) {
        if (w.severity === 'exceeded') {
          const isExactLimit = w.utilizationPct <= 100;
          list.push({
            id: `alert-${w.id}`,
            severity: 'high',
            badge:
              w.scope === 'monthly'
                ? isExactLimit
                  ? 'High Priority • 100% Monthly Limit Reached'
                  : 'High Priority • Monthly Limit Exceeded'
                : isExactLimit
                  ? 'High Priority • 100% Category Limit Reached'
                  : 'High Priority • Category Exceeded',
            dateLabel: todayFormatted,
            title: w.title,
            description: w.description,
            icon: 'error',
            ctaLabel: 'Review Budget',
            ctaPage: 'budgets',
            ctaVariant: 'primary',
          });
        } else if (w.severity === 'critical-90') {
          list.push({
            id: `alert-${w.id}`,
            severity: 'high',
            badge: w.scope === 'monthly' ? 'Critical • 90%+ Monthly Budget' : 'Critical • 90%+ Category Budget',
            dateLabel: todayFormatted,
            title: w.title,
            description: w.description,
            icon: 'warning',
            ctaLabel: 'Adjust Budget',
            ctaPage: 'budgets',
            ctaVariant: 'primary',
          });
        } else {
          list.push({
            id: `alert-${w.id}`,
            severity: 'medium',
            badge: w.scope === 'monthly' ? 'Warning • 75%+ Monthly Budget' : 'Warning • 75%+ Category Budget',
            dateLabel: todayFormatted,
            title: w.title,
            description: w.description,
            icon: 'warning',
            ctaLabel: 'View Expenses',
            ctaPage: 'expenses',
            ctaVariant: 'outline',
          });
        }
      }
    }

    if (monthlyAllowance > 0) {
      const allowancePct = roundCurrency((totalExpenses / monthlyAllowance) * 100);
      if (remainingBalance < 0) {
        list.push({
          id: 'alert-over-allowance',
          severity: 'high',
          badge: 'High Priority • Allowance Exceeded',
          dateLabel: todayFormatted,
          title: `Monthly allowance exceeded by ${formatINR(Math.abs(remainingBalance))}`,
          description: `Your logged expenses (${formatINR(totalExpenses)}) are higher than your ${formatINR(monthlyAllowance)} monthly allowance.`,
          icon: 'error',
          ctaLabel: 'Ask AI for Help',
          ctaPage: 'assistant',
          ctaVariant: 'primary',
          promptForAi: 'I exceeded my monthly allowance. Which expenses should I cut back on first?',
        });
      } else if (!currentMonthBudget && allowancePct >= 100) {
        list.push({
          id: 'alert-allowance-100',
          severity: 'high',
          badge: 'High Priority • 100% Allowance Reached',
          dateLabel: todayFormatted,
          title: `Monthly allowance fully used (${formatINR(totalExpenses)} of ${formatINR(monthlyAllowance)})`,
          description: `You have reached 100% of your ${formatINR(monthlyAllowance)} allowance for ${currentMonthLabel} with ₹0 remaining.`,
          icon: 'error',
          ctaLabel: 'Create Monthly Budget',
          ctaPage: 'budgets',
          ctaVariant: 'primary',
        });
      } else if (!currentMonthBudget && allowancePct >= 90) {
        list.push({
          id: 'alert-allowance-90',
          severity: 'high',
          badge: 'Critical • 90%+ Allowance Used',
          dateLabel: todayFormatted,
          title: `${Math.round(allowancePct)}% of your monthly allowance used`,
          description: `You have spent ${formatINR(totalExpenses)} of your ${formatINR(monthlyAllowance)} allowance with ${formatINR(remainingBalance)} remaining.`,
          icon: 'warning',
          ctaLabel: 'Plan Budget',
          ctaPage: 'budgets',
          ctaVariant: 'primary',
        });
      } else if (!currentMonthBudget && allowancePct >= 75) {
        list.push({
          id: 'alert-allowance-75',
          severity: 'medium',
          badge: 'Warning • 75%+ Allowance Used',
          dateLabel: todayFormatted,
          title: `${Math.round(allowancePct)}% of your monthly allowance used`,
          description: `You have spent ${formatINR(totalExpenses)} of your ${formatINR(monthlyAllowance)} allowance. ${formatINR(remainingBalance)} left for ${daysLeftInMonth} days.`,
          icon: 'warning',
          ctaLabel: 'View Expenses',
          ctaPage: 'expenses',
          ctaVariant: 'outline',
        });
      }

      if (remainingBalance > 0 && totalExpenses > 0) {
        const safeDaily = Math.max(0, Math.round(remainingBalance / daysLeftInMonth));
        list.push({
          id: 'alert-positive-pace',
          severity: 'positive',
          badge: 'Insight • Healthy Allowance',
          dateLabel: todayFormatted,
          title: `You have ${formatINR(remainingBalance)} remaining this month`,
          description: `Keeping daily spending near ${formatINR(safeDaily)}/day across the remaining ${daysLeftInMonth} days keeps your savings goals on track.`,
          icon: 'check_circle',
          ctaLabel: 'Move to Savings',
          ctaPage: 'goals',
          ctaVariant: 'secondary',
        });
      }
    }

    return list;
  }, [
    currentMonthBudget,
    expenses,
    remainingBalance,
    totalExpenses,
    monthlyAllowance,
    daysLeftInMonth,
    todayFormatted,
    currentMonthLabel,
  ]);

  const actionAlertCount = useMemo(
    () => alerts.filter((a) => a.severity === 'high' || a.severity === 'medium').length,
    [alerts],
  );

  const unreadAlertCount = profile?.alertsMarkedRead ? 0 : actionAlertCount;

  const snapshot = useMemo<FinancialSnapshot>(
    () => ({
      displayName: profile?.displayName || 'Student',
      currentMonthLabel,
      monthlyAllowance,
      totalBudgetLimit,
      totalExpenses,
      remainingBalance,
      monthlySavings,
      daysLeftInMonth,
      categoryTotals,
      budgets: currentMonthBudget
        ? EXPENSE_CATEGORIES.filter((cat) => (currentMonthBudget.categoryBudgets[cat] || 0) > 0).map(
            (cat) => ({
              name: cat,
              category: cat,
              limit: currentMonthBudget.categoryBudgets[cat] || 0,
              spent: categoryTotals[cat] || 0,
            }),
          )
        : [],
      goals: goals.map((g) => ({
        name: g.name,
        savedAmount: g.savedAmount,
        targetAmount: g.targetAmount,
        targetDate: g.targetDate,
      })),
      recentExpenses: expenses.slice(0, 20).map((e) => ({
        description: e.description ? `${e.title} — ${e.description}` : e.title,
        category: e.category,
        amount: e.amount,
        date: e.date,
      })),
    }),
    [
      profile?.displayName,
      currentMonthLabel,
      monthlyAllowance,
      totalBudgetLimit,
      totalExpenses,
      remainingBalance,
      monthlySavings,
      daysLeftInMonth,
      categoryTotals,
      currentMonthBudget,
      goals,
      expenses,
    ],
  );

  const value: FinanceContextValue = {
    authReady,
    authUser,
    profile,
    expenses,
    currentMonthExpenses,
    monthlyBudgets,
    currentMonthBudget,
    budgetsLoading,
    budgetsError,
    goals,
    messages,
    alerts,
    unreadAlertCount,
    totalExpenses,
    allTimeExpensesTotal,
    remainingBalance,
    totalBudgetLimit,
    totalGoalsSaved,
    totalGoalsTarget,
    categoryTotals,
    daysLeftInMonth,
    currentMonthLabel,
    snapshot,
    loadingData,
    authError,
    clearAuthError,
    registerWithEmail,
    loginWithEmail,
    resetPassword,
    signOut,
    updateProfile,
    addExpense,
    updateExpense,
    deleteExpense,
    createMonthlyBudget,
    updateMonthlyBudget,
    updateCategoryBudgetLimit,
    deleteMonthlyBudget,
    addGoal,
    contributeToGoal,
    deleteGoal,
    markAllAlertsRead,
    addChatMessage,
    clearChatMessages,
  };

  return <FinanceContext.Provider value={value}>{children}</FinanceContext.Provider>;
};

export function useFinance(): FinanceContextValue {
  const ctx = useContext(FinanceContext);
  if (!ctx) throw new Error('useFinance must be used within FinanceProvider');
  return ctx;
}
