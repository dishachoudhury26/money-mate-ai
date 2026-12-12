import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile as updateFirebaseAuthProfile,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../firebase';
import {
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
import { formatFirebaseAuthError } from '../utils/authErrors';
import {
  computeMonthlyBudgetMetrics,
  createEmptyCategoryBudgets,
  formatBudgetId,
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

interface PendingProfileData {
  displayName: string;
  monthlyAllowance: number;
  program: string;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

function buildFallbackDisplayName(user: FirebaseUser): string {
  if (user.displayName && user.displayName.trim()) {
    return user.displayName.trim().slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  }
  const emailPrefix = (user.email || '').split('@')[0]?.trim();
  if (emailPrefix) {
    return emailPrefix.slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
  }
  return 'Student';
}

export interface ExpenseWriteInput {
  title: string;
  amount: number;
  category: ExpenseCategory;
  date: string;
  paymentMethod: PaymentMethod;
  description?: string;
}

interface FinanceContextValue {
  authReady: boolean;
  firebaseUser: FirebaseUser | null;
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
  registerWithEmail: (input: RegistrationInput) => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  signInWithGoogle: () => Promise<void>;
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

export const FinanceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [profileReadyUid, setProfileReadyUid] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [loadingData, setLoadingData] = useState(false);
  const [budgetsLoading, setBudgetsLoading] = useState(false);
  const [budgetsError, setBudgetsError] = useState<string | null>(null);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [monthlyBudgets, setMonthlyBudgets] = useState<MonthlyBudget[]>([]);
  const [goals, setGoals] = useState<SavingsGoal[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const pendingRegistrationRef = useRef<PendingProfileData | null>(null);
  const profileInitInFlightRef = useRef<Map<string, Promise<void>>>(new Map());

  const ensureUserProfile = useCallback(async (user: FirebaseUser): Promise<void> => {
    const existingPromise = profileInitInFlightRef.current.get(user.uid);
    if (existingPromise) {
      return existingPromise;
    }

    const task = (async () => {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);
      const pending = pendingRegistrationRef.current;

      if (!snap.exists()) {
        const displayName = (pending?.displayName || buildFallbackDisplayName(user))
          .trim()
          .slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX) || 'Student';
        const email = (user.email || '').trim().slice(0, SCHEMA_LIMITS.EMAIL_MAX);
        const program = (pending?.program || 'Student')
          .trim()
          .slice(0, SCHEMA_LIMITS.PROGRAM_MAX) || 'Student';
        const monthlyAllowance = Math.max(
          0,
          Math.min(10000000, Number(pending?.monthlyAllowance ?? 5000) || 0),
        );

        await setDoc(userRef, {
          uid: user.uid,
          displayName,
          email,
          program,
          monthlyAllowance,
          monthlySavings: 0,
          alertsMarkedRead: false,
          seededDemo: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      pendingRegistrationRef.current = null;
    })();

    profileInitInFlightRef.current.set(user.uid, task);
    try {
      await task;
    } finally {
      profileInitInFlightRef.current.delete(user.uid);
    }
  }, []);

  // Listen to real Firebase Authentication state changes
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, async (user) => {
      if (!active) return;

      if (!user) {
        setFirebaseUser(null);
        setProfileReadyUid(null);
        setProfile(null);
        setExpenses([]);
        setMonthlyBudgets([]);
        setBudgetsLoading(false);
        setBudgetsError(null);
        setGoals([]);
        setMessages([]);
        setLoadingData(false);
        setAuthReady(true);
        return;
      }

      setFirebaseUser(user);
      setLoadingData(true);
      try {
        await ensureUserProfile(user);
        if (active) {
          setProfileReadyUid(user.uid);
        }
      } catch (err) {
        if (active) {
          setLoadingData(false);
          setAuthReady(true);
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
      } finally {
        if (active) {
          setLoadingData(false);
          setAuthReady(true);
        }
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [ensureUserProfile]);

  // Subscribe to Firestore documents strictly scoped to the authenticated user's UID
  const uid = firebaseUser?.uid ?? null;
  useEffect(() => {
    if (!authReady || !uid || profileReadyUid !== uid) return;

    const profilePath = `users/${uid}`;
    const unsubProfile = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data();
          setProfile({
            uid,
            displayName: String(d.displayName || 'Student'),
            email: String(d.email || firebaseUser?.email || ''),
            program: String(d.program || 'Student'),
            monthlyAllowance: Number(d.monthlyAllowance ?? 0),
            monthlySavings: Number(d.monthlySavings ?? 0),
            alertsMarkedRead: Boolean(d.alertsMarkedRead),
            seededDemo: Boolean(d.seededDemo),
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, profilePath),
    );

    const expensesPath = `users/${uid}/expenses`;
    const unsubExpenses = onSnapshot(
      query(
        collection(db, 'users', uid, 'expenses'),
        where('ownerId', '==', uid),
        orderBy('date', 'desc'),
        limit(200),
      ),
      (snap) => {
        const list: Expense[] = snap.docs
          .map((d) => {
            const data = d.data();
            const hasExplicitTitle = typeof data.title === 'string' && data.title.trim().length > 0;
            const title = hasExplicitTitle
              ? String(data.title).trim()
              : String(data.description || 'Expense').trim() || 'Expense';
            const description = hasExplicitTitle
              ? String(data.description || '').trim()
              : String(data.merchant || '').trim();
            const rawCategory = String(data.category || 'Others') as ExpenseCategory;
            const category: ExpenseCategory = EXPENSE_CATEGORIES.includes(rawCategory)
              ? rawCategory
              : 'Others';
            const rawMethod = String(data.paymentMethod || 'UPI') as PaymentMethod;
            const paymentMethod: PaymentMethod = PAYMENT_METHODS.includes(rawMethod)
              ? rawMethod
              : 'UPI';
            const createdAtMs = data.createdAt?.toMillis ? data.createdAt.toMillis() : 0;
            return {
              id: d.id,
              ownerId: String(data.ownerId || uid),
              title,
              description,
              category,
              amount: Number(data.amount || 0),
              date: String(data.date || getTodayIsoDate()),
              paymentMethod,
              createdAtMs,
            };
          })
          .sort((a, b) => {
            const dateCmp = b.date.localeCompare(a.date);
            if (dateCmp !== 0) return dateCmp;
            return b.createdAtMs - a.createdAtMs;
          });
        setExpenses(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, expensesPath),
    );

    const budgetsPath = `users/${uid}/budgets`;
    setBudgetsLoading(true);
    setBudgetsError(null);
    const unsubBudgets = onSnapshot(
      query(collection(db, 'users', uid, 'budgets'), where('ownerId', '==', uid), limit(60)),
      (snap) => {
        const list: MonthlyBudget[] = [];
        for (const d of snap.docs) {
          const data = d.data();
          const month = Number(data.month);
          const year = Number(data.year);
          const totalBudget = Number(data.totalBudget);
          if (
            !Number.isInteger(month) ||
            month < 1 ||
            month > 12 ||
            !Number.isInteger(year) ||
            year < 2000 ||
            year > 2100 ||
            !Number.isFinite(totalBudget) ||
            totalBudget <= 0 ||
            !data.categoryBudgets ||
            typeof data.categoryBudgets !== 'object'
          ) {
            continue;
          }

          const rawCb = data.categoryBudgets as Record<string, unknown>;
          const categoryBudgets = createEmptyCategoryBudgets();
          for (const cat of EXPENSE_CATEGORIES) {
            const rawVal = rawCb[cat] ?? rawCb[cat.toLowerCase()];
            const val = typeof rawVal === 'number' ? rawVal : Number(rawVal);
            categoryBudgets[cat] = Number.isFinite(val) && val >= 0 ? roundCurrency(val) : 0;
          }

          list.push({
            id: d.id,
            ownerId: String(data.ownerId || uid),
            month,
            year,
            totalBudget: roundCurrency(totalBudget),
            categoryBudgets,
            createdAtMs: data.createdAt?.toMillis ? data.createdAt.toMillis() : 0,
            updatedAtMs: data.updatedAt?.toMillis ? data.updatedAt.toMillis() : 0,
          });
        }
        list.sort((a, b) => (b.year !== a.year ? b.year - a.year : b.month - a.month));
        setMonthlyBudgets(list);
        setBudgetsLoading(false);
        setBudgetsError(null);
      },
      (err) => {
        setBudgetsLoading(false);
        setBudgetsError('Unable to sync your monthly budgets from Cloud Firestore.');
        handleFirestoreError(err, OperationType.LIST, budgetsPath);
      },
    );

    const goalsPath = `users/${uid}/goals`;
    const unsubGoals = onSnapshot(
      query(collection(db, 'users', uid, 'goals'), where('ownerId', '==', uid), limit(30)),
      (snap) => {
        const list: SavingsGoal[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            name: String(data.name || ''),
            targetAmount: Number(data.targetAmount || 0),
            savedAmount: Number(data.savedAmount || 0),
            targetDate: String(data.targetDate || getTodayIsoDate()),
            icon: String(data.icon || 'savings'),
          };
        });
        setGoals(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, goalsPath),
    );

    const chatPath = `users/${uid}/chatMessages`;
    const unsubChat = onSnapshot(
      query(
        collection(db, 'users', uid, 'chatMessages'),
        where('ownerId', '==', uid),
        orderBy('createdAt', 'asc'),
        limit(50),
      ),
      (snap) => {
        const list: ChatMessage[] = snap.docs.map((d) => {
          const data = d.data();
          const ts = data.createdAt?.toMillis ? data.createdAt.toMillis() : Date.now();
          return {
            id: d.id,
            ownerId: String(data.ownerId || uid),
            role: data.role === 'user' ? 'user' : 'assistant',
            content: String(data.content || ''),
            createdAtMs: ts,
          };
        });
        setMessages(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, chatPath),
    );

    return () => {
      unsubProfile();
      unsubExpenses();
      unsubBudgets();
      unsubGoals();
      unsubChat();
    };
  }, [authReady, uid, profileReadyUid, firebaseUser?.email]);

  const clearAuthError = useCallback(() => setAuthError(null), []);

  const registerWithEmail = useCallback(
    async (input: RegistrationInput) => {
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

      pendingRegistrationRef.current = {
        displayName: cleanName,
        monthlyAllowance: cleanAllowance,
        program: cleanProgram,
      };

      try {
        const credential = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
        await updateFirebaseAuthProfile(credential.user, { displayName: cleanName });
        await ensureUserProfile(credential.user);
      } catch (err) {
        pendingRegistrationRef.current = null;
        const msg = formatFirebaseAuthError(err);
        setAuthError(msg);
        throw new Error(msg);
      }
    },
    [ensureUserProfile],
  );

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    setAuthError(null);
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      const msg = 'Please enter both your email address and password.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await signInWithEmailAndPassword(auth, cleanEmail, password);
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const resetPassword = useCallback(async (email: string) => {
    setAuthError(null);
    const cleanEmail = email.trim();
    if (!cleanEmail) {
      const msg = 'Please enter your email address to receive a password reset link.';
      setAuthError(msg);
      throw new Error(msg);
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      const msg = formatFirebaseAuthError(err);
      setAuthError(msg);
      throw new Error(msg);
    }
  }, []);

  const signOut = useCallback(async () => {
    setAuthError(null);
    pendingRegistrationRef.current = null;
    await firebaseSignOut(auth);
    setProfileReadyUid(null);
    setProfile(null);
    setExpenses([]);
    setMonthlyBudgets([]);
    setBudgetsLoading(false);
    setBudgetsError(null);
    setGoals([]);
    setMessages([]);
  }, []);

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

      const path = `users/${uid}`;
      try {
        await updateDoc(doc(db, 'users', uid), {
          ...sanitized,
          updatedAt: serverTimestamp(),
        });
        if (sanitized.displayName && auth.currentUser) {
          await updateFirebaseAuthProfile(auth.currentUser, { displayName: sanitized.displayName });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
        throw err;
      }
    },
    [uid],
  );

  const resetAlertsReadIfNeeded = useCallback(async () => {
    if (!uid || !profile?.alertsMarkedRead) return;
    try {
      await updateDoc(doc(db, 'users', uid), {
        alertsMarkedRead: false,
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Non-blocking best-effort refresh so newly triggered alerts re-appear on the bell badge
    }
  }, [uid, profile?.alertsMarkedRead]);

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
      const id = generateId('exp');
      const path = `users/${uid}/expenses/${id}`;
      try {
        await setDoc(doc(db, 'users', uid, 'expenses', id), {
          ownerId: uid,
          title: clean.title,
          description: clean.description,
          category: clean.category,
          amount: clean.amount,
          date: clean.date,
          paymentMethod: clean.paymentMethod,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await resetAlertsReadIfNeeded();
        return id;
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
        throw err;
      }
    },
    [uid, validateAndSanitizeExpense, resetAlertsReadIfNeeded],
  );

  const updateExpense = useCallback(
    async (id: string, input: ExpenseWriteInput): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to update an expense.');
      }
      const clean = validateAndSanitizeExpense(input);
      const path = `users/${uid}/expenses/${id}`;
      try {
        await updateDoc(doc(db, 'users', uid, 'expenses', id), {
          title: clean.title,
          description: clean.description,
          merchant: deleteField(),
          category: clean.category,
          amount: clean.amount,
          date: clean.date,
          paymentMethod: clean.paymentMethod,
          updatedAt: serverTimestamp(),
        });
        await resetAlertsReadIfNeeded();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
        throw err;
      }
    },
    [uid, validateAndSanitizeExpense, resetAlertsReadIfNeeded],
  );

  const deleteExpense = useCallback(
    async (id: string): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to delete an expense.');
      }
      const path = `users/${uid}/expenses/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'expenses', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
        throw err;
      }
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

      const canonicalCategories: CategoryBudgetMap = {
        Food: cleanCategories.Food,
        Transport: cleanCategories.Transport,
        Education: cleanCategories.Education,
        Shopping: cleanCategories.Shopping,
        Entertainment: cleanCategories.Entertainment,
        Healthcare: cleanCategories.Healthcare,
        Others: cleanCategories.Others,
      };

      return { totalBudget, categoryBudgets: canonicalCategories };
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

      const budgetId = formatBudgetId(year, month);
      const ref = doc(db, 'users', uid, 'budgets', budgetId);
      const path = `users/${uid}/budgets/${budgetId}`;

      try {
        const existingSnap = await getDoc(ref);
        if (existingSnap.exists()) {
          throw new Error(
            `A budget for ${formatMonthYearLabel(year, month)} already exists. Edit the existing budget instead of creating a duplicate.`,
          );
        }

        await setDoc(ref, {
          ownerId: uid,
          month,
          year,
          totalBudget: clean.totalBudget,
          categoryBudgets: {
            Food: clean.categoryBudgets.Food,
            Transport: clean.categoryBudgets.Transport,
            Education: clean.categoryBudgets.Education,
            Shopping: clean.categoryBudgets.Shopping,
            Entertainment: clean.categoryBudgets.Entertainment,
            Healthcare: clean.categoryBudgets.Healthcare,
            Others: clean.categoryBudgets.Others,
          },
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        await resetAlertsReadIfNeeded();
        return budgetId;
      } catch (err) {
        if (err instanceof Error && err.message.includes('already exists')) {
          throw err;
        }
        handleFirestoreError(err, OperationType.CREATE, path);
        throw err;
      }
    },
    [uid, validateBudgetPayload, resetAlertsReadIfNeeded],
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
      const path = `users/${uid}/budgets/${id}`;
      try {
        await updateDoc(doc(db, 'users', uid, 'budgets', id), {
          totalBudget: clean.totalBudget,
          categoryBudgets: {
            Food: clean.categoryBudgets.Food,
            Transport: clean.categoryBudgets.Transport,
            Education: clean.categoryBudgets.Education,
            Shopping: clean.categoryBudgets.Shopping,
            Entertainment: clean.categoryBudgets.Entertainment,
            Healthcare: clean.categoryBudgets.Healthcare,
            Others: clean.categoryBudgets.Others,
          },
          updatedAt: serverTimestamp(),
        });
        await resetAlertsReadIfNeeded();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
        throw err;
      }
    },
    [uid, validateBudgetPayload, resetAlertsReadIfNeeded],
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

      const ref = doc(db, 'users', uid, 'budgets', id);
      const path = `users/${uid}/budgets/${id}`;
      let liveTotalBudget = 0;
      const liveCategories = createEmptyCategoryBudgets();

      try {
        const snap = await getDoc(ref);
        if (!snap.exists()) {
          throw new Error('Monthly budget record could not be found.');
        }
        const data = snap.data();
        liveTotalBudget = roundCurrency(Number(data.totalBudget));
        const rawCb = (data.categoryBudgets ?? {}) as Record<string, unknown>;
        for (const cat of EXPENSE_CATEGORIES) {
          const rawVal = rawCb[cat] ?? rawCb[cat.toLowerCase()];
          const parsed = typeof rawVal === 'number' ? rawVal : Number(rawVal);
          liveCategories[cat] = Number.isFinite(parsed) && parsed >= 0 ? roundCurrency(parsed) : 0;
        }
      } catch (err) {
        if (err instanceof Error && err.message.includes('could not be found')) {
          throw err;
        }
        handleFirestoreError(err, OperationType.GET, path);
        throw err;
      }

      const nextCategories: CategoryBudgetMap = {
        ...liveCategories,
        [category]: numericLimit,
      };
      const nextAllocated = sumCategoryBudgets(nextCategories);
      const nextTotal =
        autoIncreaseTotal && nextAllocated > liveTotalBudget
          ? nextAllocated
          : liveTotalBudget;

      await updateMonthlyBudget(id, {
        totalBudget: nextTotal,
        categoryBudgets: nextCategories,
      });
    },
    [uid, updateMonthlyBudget],
  );

  const deleteMonthlyBudget = useCallback(
    async (id: string): Promise<void> => {
      if (!uid) {
        throw new Error('You must be signed in to delete a budget.');
      }
      const path = `users/${uid}/budgets/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'budgets', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
        throw err;
      }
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
      const id = generateId('goal');

      const path = `users/${uid}/goals/${id}`;
      try {
        await setDoc(doc(db, 'users', uid, 'goals', id), {
          ownerId: uid,
          name: cleanName,
          targetAmount: cleanTarget,
          savedAmount: cleanSaved,
          targetDate: input.targetDate,
          icon: cleanIcon,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
        throw err;
      }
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

      const goalRef = doc(db, 'users', uid, 'goals', id);
      const userRef = doc(db, 'users', uid);
      const path = `users/${uid}/goals/${id}`;
      try {
        const [goalSnap, userSnap] = await Promise.all([getDoc(goalRef), getDoc(userRef)]);
        if (!goalSnap.exists()) {
          throw new Error('Savings goal could not be found.');
        }
        const liveSaved = Number(goalSnap.data().savedAmount || 0);
        const liveMonthlySavings = userSnap.exists() ? Number(userSnap.data().monthlySavings || 0) : 0;

        const nextSaved = roundCurrency(Math.min(100000000, liveSaved + addAmt));
        const nextMonthlySavings = roundCurrency(Math.min(10000000, liveMonthlySavings + addAmt));

        const batch = writeBatch(db);
        batch.update(goalRef, {
          savedAmount: nextSaved,
          updatedAt: serverTimestamp(),
        });
        batch.update(userRef, {
          monthlySavings: nextMonthlySavings,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch (err) {
        if (err instanceof Error && err.message.includes('could not be found')) {
          throw err;
        }
        handleFirestoreError(err, OperationType.UPDATE, path);
        throw err;
      }
    },
    [uid],
  );

  const deleteGoal = useCallback(
    async (id: string) => {
      if (!uid) {
        throw new Error('You must be signed in to delete a savings goal.');
      }
      const path = `users/${uid}/goals/${id}`;
      try {
        await deleteDoc(doc(db, 'users', uid, 'goals', id));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
        throw err;
      }
    },
    [uid],
  );

  const markAllAlertsRead = useCallback(async () => {
    if (!uid) return;
    const path = `users/${uid}`;
    try {
      await updateDoc(doc(db, 'users', uid), {
        alertsMarkedRead: true,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [uid]);

  const addChatMessage = useCallback(
    async (role: 'user' | 'assistant', content: string) => {
      if (!uid) return;
      const clean = content.trim().slice(0, SCHEMA_LIMITS.CHAT_CONTENT_MAX);
      if (!clean) return;
      const id = generateId('msg');

      const path = `users/${uid}/chatMessages/${id}`;
      try {
        await setDoc(doc(db, 'users', uid, 'chatMessages', id), {
          ownerId: uid,
          role,
          content: clean,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [uid],
  );

  const clearChatMessages = useCallback(async () => {
    if (!uid || messages.length === 0) return;
    const batch = writeBatch(db);
    for (const m of messages) {
      batch.delete(doc(db, 'users', uid, 'chatMessages', m.id));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `users/${uid}/chatMessages`);
    }
  }, [uid, messages]);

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
    firebaseUser,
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
    signInWithGoogle,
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
