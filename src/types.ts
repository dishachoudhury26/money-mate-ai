export type ExpenseCategory =
  | 'Food'
  | 'Transport'
  | 'Education'
  | 'Shopping'
  | 'Entertainment'
  | 'Healthcare'
  | 'Others';

export const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Food',
  'Transport',
  'Education',
  'Shopping',
  'Entertainment',
  'Healthcare',
  'Others',
];

export type PaymentMethod = 'UPI' | 'Debit' | 'Cash' | 'Card';

export const PAYMENT_METHODS: PaymentMethod[] = ['UPI', 'Debit', 'Cash', 'Card'];

export type PageId =
  | 'dashboard'
  | 'expenses'
  | 'budgets'
  | 'assistant'
  | 'goals'
  | 'alerts'
  | 'advisor';

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  program: string;
  monthlyAllowance: number;
  monthlySavings: number;
  alertsMarkedRead: boolean;
  seededDemo: boolean;
}

export interface Expense {
  id: string;
  ownerId: string;
  title: string;
  description: string;
  category: ExpenseCategory;
  amount: number;
  date: string; // YYYY-MM-DD
  paymentMethod: PaymentMethod;
  createdAtMs: number;
}

export type CategoryBudgetMap = Record<ExpenseCategory, number>;

export interface MonthlyBudget {
  id: string; // Deterministic YYYY-MM
  ownerId: string;
  month: number; // 1..12
  year: number; // 2000..2100
  totalBudget: number;
  categoryBudgets: CategoryBudgetMap;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface MonthlyBudgetWriteInput {
  month: number;
  year: number;
  totalBudget: number;
  categoryBudgets: CategoryBudgetMap;
}

export interface SavingsGoal {
  id: string;
  ownerId: string;
  name: string;
  targetAmount: number;
  savedAmount: number;
  targetDate: string; // YYYY-MM-DD
  icon: string;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAtMs: number;
}

export interface SpendingAlert {
  id: string;
  severity: 'high' | 'medium' | 'positive';
  badge: string;
  dateLabel: string;
  title: string;
  description: string;
  icon: string;
  ctaLabel: string;
  ctaPage: PageId;
  ctaVariant: 'primary' | 'secondary' | 'outline';
  promptForAi?: string;
}

export interface FinancialSnapshot {
  displayName: string;
  currentMonthLabel: string;
  monthlyAllowance: number;
  totalBudgetLimit: number;
  totalExpenses: number;
  remainingBalance: number;
  monthlySavings: number;
  daysLeftInMonth: number;
  categoryTotals: Record<string, number>;
  budgets: Array<{ name: string; category: string; limit: number; spent: number }>;
  goals: Array<{ name: string; savedAmount: number; targetAmount: number; targetDate: string }>;
  recentExpenses: Array<{ description: string; category: string; amount: number; date: string }>;
}

// Validation limits synchronized with Supabase PostgreSQL constraints
export const SCHEMA_LIMITS = {
  DISPLAY_NAME_MAX: 80,
  EMAIL_MAX: 160,
  PROGRAM_MAX: 60,
  EXPENSE_TITLE_MAX: 120,
  EXPENSE_DESC_MAX: 300,
  BUDGET_NAME_MAX: 60,
  BUDGET_CATEGORY_MAX: 40,
  GOAL_NAME_MAX: 80,
  ICON_MAX: 40,
  CHAT_CONTENT_MAX: 4000,
  DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
} as const;
