import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import {
  EXPENSE_CATEGORIES,
  Expense,
  ExpenseCategory,
  PAYMENT_METHODS,
  PaymentMethod,
  SCHEMA_LIMITS,
} from '../types';
import {
  formatBudgetId,
  getCurrentMonthYear,
  MONTH_NAMES,
  roundCurrency,
} from '../utils/budgetAnalytics';
import {
  formatDateShort,
  formatINR,
  getCurrentYearMonth,
  getRelativeIsoDate,
  getTodayIsoDate,
  isValidCalendarDate,
} from '../utils/formatters';

function parseAmountString(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

interface ExpenseTrackerScreenProps {
  focusFormSignal?: number;
}

type DateFilterPreset = 'all' | 'this-month' | 'month-year' | 'last-7' | 'last-30' | 'custom';
type SortOption = 'date-desc' | 'date-asc' | 'amount-desc' | 'amount-asc';

const CATEGORY_STYLE: Record<
  ExpenseCategory,
  { badgeClass: string; iconWrapClass: string; icon: string }
> = {
  Food: {
    badgeClass: 'bg-light-primary-container text-light-on-primary-container',
    iconWrapClass: 'bg-light-primary-container text-light-primary',
    icon: 'restaurant',
  },
  Transport: {
    badgeClass: 'bg-success-container text-on-success-container',
    iconWrapClass: 'bg-success-container text-on-success-container',
    icon: 'directions_subway',
  },
  Education: {
    badgeClass: 'bg-light-tertiary-container text-light-on-tertiary-container',
    iconWrapClass: 'bg-light-tertiary-container text-light-on-tertiary-container',
    icon: 'menu_book',
  },
  Shopping: {
    badgeClass: 'bg-warning-container text-on-warning-container',
    iconWrapClass: 'bg-warning-container text-on-warning-container',
    icon: 'shopping_bag',
  },
  Entertainment: {
    badgeClass: 'bg-light-surface-container-high text-light-on-surface',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
    icon: 'movie',
  },
  Healthcare: {
    badgeClass: 'bg-success-container text-light-secondary',
    iconWrapClass: 'bg-success-container text-light-secondary',
    icon: 'medical_services',
  },
  Others: {
    badgeClass: 'bg-light-surface-container-high text-light-on-surface',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
    icon: 'category',
  },
};

const PAYMENT_METHOD_ICON: Record<PaymentMethod, string> = {
  UPI: 'qr_code_2',
  Debit: 'credit_card',
  Cash: 'payments',
  Card: 'credit_score',
};

function validateExpenseFields(fields: {
  title: string;
  amountStr: string;
  category: string;
  date: string;
  paymentMethod: string;
  description: string;
}): string | null {
  const trimmedTitle = fields.title.trim();
  if (!trimmedTitle) {
    return 'Please enter an expense title (for example, "Campus Canteen Lunch").';
  }
  if (trimmedTitle.length > SCHEMA_LIMITS.EXPENSE_TITLE_MAX) {
    return `Expense title must be ${SCHEMA_LIMITS.EXPENSE_TITLE_MAX} characters or fewer.`;
  }

  const parsedAmount = parseAmountString(fields.amountStr);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return 'Please enter a valid amount greater than ₹0.';
  }
  if (parsedAmount > 10000000) {
    return 'Amount cannot exceed ₹1,00,00,000.';
  }

  if (!EXPENSE_CATEGORIES.includes(fields.category as ExpenseCategory)) {
    return 'Please select a valid expense category.';
  }

  if (!isValidCalendarDate(fields.date)) {
    return 'Please select a valid expense date.';
  }

  if (!PAYMENT_METHODS.includes(fields.paymentMethod as PaymentMethod)) {
    return 'Please select a valid payment method.';
  }

  if (fields.description.trim().length > SCHEMA_LIMITS.EXPENSE_DESC_MAX) {
    return `Description must be ${SCHEMA_LIMITS.EXPENSE_DESC_MAX} characters or fewer.`;
  }

  return null;
}

export const ExpenseTrackerScreen: React.FC<ExpenseTrackerScreenProps> = ({ focusFormSignal }) => {
  const {
    profile,
    expenses,
    currentMonthExpenses,
    totalExpenses,
    remainingBalance,
    categoryTotals,
    currentMonthLabel,
    addExpense,
    updateExpense,
    deleteExpense,
  } = useFinance();

  const titleInputRef = useRef<HTMLInputElement>(null);
  const formCardRef = useRef<HTMLElement>(null);
  const addInFlightRef = useRef(false);
  const lastSubmittedRef = useRef<{ signature: string; timestamp: number } | null>(null);

  // Add Expense form state
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('Food');
  const [date, setDate] = useState(() => getTodayIsoDate());
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('UPI');
  const [description, setDescription] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Search, filter & sort state
  const currentMY = useMemo(() => getCurrentMonthYear(), []);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'All' | ExpenseCategory>('All');
  const [datePreset, setDatePreset] = useState<DateFilterPreset>('all');
  const [filterMonth, setFilterMonth] = useState<number>(currentMY.month);
  const [filterYear, setFilterYear] = useState<number>(currentMY.year);
  const [customStartDate, setCustomStartDate] = useState(() => `${getCurrentYearMonth()}-01`);
  const [customEndDate, setCustomEndDate] = useState(() => getTodayIsoDate());
  const [sortBy, setSortBy] = useState<SortOption>('date-desc');

  // View Details modal state
  const [viewingExpense, setViewingExpense] = useState<Expense | null>(null);

  // Edit modal state
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editCategory, setEditCategory] = useState<ExpenseCategory>('Food');
  const [editDate, setEditDate] = useState(() => getTodayIsoDate());
  const [editMethod, setEditMethod] = useState<PaymentMethod>('UPI');
  const [editDescription, setEditDescription] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation modal state
  const [deletingExpense, setDeletingExpense] = useState<Expense | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (focusFormSignal && focusFormSignal > 0) {
      formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      titleInputRef.current?.focus();
    }
  }, [focusFormSignal]);

  useEffect(() => {
    if (!feedbackBanner) return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 4000);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const topCategoryEntry = useMemo(() => {
    const entries = Object.entries(categoryTotals);
    if (entries.length === 0) return { name: 'None yet', total: 0, icon: 'category' };
    entries.sort((a, b) => b[1] - a[1]);
    const name = entries[0][0] as ExpenseCategory;
    return {
      name,
      total: entries[0][1],
      icon: CATEGORY_STYLE[name]?.icon || 'category',
    };
  }, [categoryTotals]);

  const currentYearMonth = useMemo(() => getCurrentYearMonth(), []);
  const todayIso = useMemo(() => getTodayIsoDate(), []);
  const last7Start = useMemo(() => getRelativeIsoDate(-6), []);
  const last30Start = useMemo(() => getRelativeIsoDate(-29), []);
  const selectedYearMonth = useMemo(
    () => formatBudgetId(filterYear, filterMonth),
    [filterYear, filterMonth],
  );

  const filterYearOptions = useMemo(() => {
    const years = new Set<number>([
      currentMY.year - 3,
      currentMY.year - 2,
      currentMY.year - 1,
      currentMY.year,
      currentMY.year + 1,
      currentMY.year + 2,
      filterYear,
    ]);
    for (const exp of expenses) {
      const yr = Number(exp.date.slice(0, 4));
      if (Number.isInteger(yr) && yr >= 2000 && yr <= 2100) {
        years.add(yr);
      }
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [currentMY.year, filterYear, expenses]);

  const stepFilterMonth = (delta: number) => {
    const dt = new Date(filterYear, filterMonth - 1 + delta, 1);
    setFilterYear(dt.getFullYear());
    setFilterMonth(dt.getMonth() + 1);
  };

  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const matched = expenses.filter((exp) => {
      if (activeCategory !== 'All' && exp.category !== activeCategory) {
        return false;
      }

      if (datePreset === 'this-month' && !exp.date.startsWith(currentYearMonth)) {
        return false;
      } else if (datePreset === 'month-year' && !exp.date.startsWith(selectedYearMonth)) {
        return false;
      } else if (datePreset === 'last-7' && (exp.date < last7Start || exp.date > todayIso)) {
        return false;
      } else if (datePreset === 'last-30' && (exp.date < last30Start || exp.date > todayIso)) {
        return false;
      } else if (datePreset === 'custom') {
        if (customStartDate && exp.date < customStartDate) return false;
        if (customEndDate && exp.date > customEndDate) return false;
      }

      if (q) {
        const haystack = `${exp.title} ${exp.description} ${exp.category} ${exp.paymentMethod} ${exp.date} ${exp.amount}`.toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    const sorted = [...matched];
    sorted.sort((a, b) => {
      switch (sortBy) {
        case 'date-asc': {
          const cmp = a.date.localeCompare(b.date);
          return cmp !== 0 ? cmp : a.createdAtMs - b.createdAtMs;
        }
        case 'amount-desc': {
          const cmp = b.amount - a.amount;
          return cmp !== 0 ? cmp : b.date.localeCompare(a.date);
        }
        case 'amount-asc': {
          const cmp = a.amount - b.amount;
          return cmp !== 0 ? cmp : b.date.localeCompare(a.date);
        }
        case 'date-desc':
        default: {
          const cmp = b.date.localeCompare(a.date);
          return cmp !== 0 ? cmp : b.createdAtMs - a.createdAtMs;
        }
      }
    });

    return sorted;
  }, [
    expenses,
    searchQuery,
    activeCategory,
    datePreset,
    currentYearMonth,
    selectedYearMonth,
    todayIso,
    last7Start,
    last30Start,
    customStartDate,
    customEndDate,
    sortBy,
  ]);

  const filteredTotal = useMemo(
    () => roundCurrency(filteredExpenses.reduce((sum, exp) => sum + exp.amount, 0)),
    [filteredExpenses],
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    activeCategory !== 'All' ||
    datePreset !== 'all' ||
    sortBy !== 'date-desc';

  const resetFilters = () => {
    setSearchQuery('');
    setActiveCategory('All');
    setDatePreset('all');
    setFilterMonth(currentMY.month);
    setFilterYear(currentMY.year);
    setCustomStartDate(`${getCurrentYearMonth()}-01`);
    setCustomEndDate(getTodayIsoDate());
    setSortBy('date-desc');
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (addInFlightRef.current || submitting) return;

    setFormError(null);
    const validationErr = validateExpenseFields({
      title,
      amountStr: amount,
      category,
      date,
      paymentMethod,
      description,
    });
    if (validationErr) {
      setFormError(validationErr);
      return;
    }

    const numericAmt = roundCurrency(parseAmountString(amount));
    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();
    const signature = `${trimmedTitle.toLowerCase()}|${numericAmt}|${category}|${date}|${paymentMethod}|${trimmedDesc.toLowerCase()}`;
    const now = Date.now();

    if (
      lastSubmittedRef.current &&
      lastSubmittedRef.current.signature === signature &&
      now - lastSubmittedRef.current.timestamp < 5000
    ) {
      setFormError('This exact expense was just logged a moment ago. Please avoid duplicate entries.');
      return;
    }

    addInFlightRef.current = true;
    setSubmitting(true);
    try {
      await addExpense({
        title: trimmedTitle,
        amount: numericAmt,
        category,
        date,
        paymentMethod,
        description: trimmedDesc,
      });
      lastSubmittedRef.current = { signature, timestamp: Date.now() };
      setTitle('');
      setAmount('');
      setDescription('');
      setDate(getTodayIsoDate());
      setFeedbackBanner(`Added "${trimmedTitle}" (${formatINR(numericAmt)}) to your expense history.`);
      titleInputRef.current?.focus();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to save expense. Please try again.');
    } finally {
      addInFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const openEditModal = (exp: Expense) => {
    setViewingExpense(null);
    setEditError(null);
    setEditingExpense(exp);
    setEditTitle(exp.title);
    setEditAmount(String(exp.amount));
    setEditCategory(exp.category);
    setEditDate(exp.date);
    setEditMethod(exp.paymentMethod || 'UPI');
    setEditDescription(exp.description || '');
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense || savingEdit) return;

    setEditError(null);
    const validationErr = validateExpenseFields({
      title: editTitle,
      amountStr: editAmount,
      category: editCategory,
      date: editDate,
      paymentMethod: editMethod,
      description: editDescription,
    });
    if (validationErr) {
      setEditError(validationErr);
      return;
    }

    setSavingEdit(true);
    try {
      const numericAmt = roundCurrency(parseAmountString(editAmount));
      const trimmedTitle = editTitle.trim();
      await updateExpense(editingExpense.id, {
        title: trimmedTitle,
        amount: numericAmt,
        category: editCategory,
        date: editDate,
        paymentMethod: editMethod,
        description: editDescription.trim(),
      });
      setEditingExpense(null);
      setFeedbackBanner(`Updated "${trimmedTitle}" (${formatINR(numericAmt)}).`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Unable to update expense. Please try again.');
    } finally {
      setSavingEdit(false);
    }
  };

  const openDeleteModal = (exp: Expense) => {
    setViewingExpense(null);
    setDeleteError(null);
    setDeletingExpense(exp);
  };

  const handleConfirmDelete = async () => {
    if (!deletingExpense || deletingBusy) return;
    setDeletingBusy(true);
    setDeleteError(null);
    try {
      const deletedTitle = deletingExpense.title;
      await deleteExpense(deletingExpense.id);
      setDeletingExpense(null);
      setFeedbackBanner(`Deleted "${deletedTitle}" from your records.`);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete expense. Please try again.');
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-7xl w-full mx-auto flex flex-col gap-gutter-lg">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface tracking-tight">
            Expense Tracker
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Log, search, and manage your real expenses against your {formatINR(profile?.monthlyAllowance ?? 0)} monthly allowance.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            formCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            titleInputRef.current?.focus();
          }}
          className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-gutter-xs px-5 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change shadow-sm shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
            add
          </span>
          <span>Add Expense</span>
        </button>
      </div>

      {/* Live Status Toast */}
      {feedbackBanner && (
        <div
          role="status"
          className="p-3.5 rounded-md bg-success-container text-on-success-container border border-emerald-green/30 flex items-center justify-between gap-gutter-sm"
        >
          <div className="flex items-center gap-gutter-xs">
            <span className="material-symbols-outlined text-[18px] shrink-0">check_circle</span>
            <span className="font-label text-label-md">{feedbackBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedbackBanner(null)}
            aria-label="Dismiss message"
            className="p-1 rounded hover:bg-emerald-green/15 transition-colors"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {/* 3-Metric Summary Strip */}
      <section aria-label="Expense Summary" className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between gap-gutter-sm">
          <div className="min-w-0">
            <span className="font-label text-label-md text-light-on-surface-variant">
              Spent ({currentMonthLabel})
            </span>
            <p className="font-headline text-headline-md text-light-on-surface tabular-nums">
              {formatINR(totalExpenses)}
            </p>
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {currentMonthExpenses.length} {currentMonthExpenses.length === 1 ? 'expense' : 'expenses'} this month
            </span>
          </div>
          <span className="w-10 h-10 rounded-md bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[20px]">receipt_long</span>
          </span>
        </article>

        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between gap-gutter-sm">
          <div className="min-w-0">
            <span className="font-label text-label-md text-light-on-surface-variant">
              {hasActiveFilters ? 'Filtered Results' : 'Remaining Allowance'}
            </span>
            <p
              className={`font-headline text-headline-md tabular-nums ${
                !hasActiveFilters && remainingBalance < 0
                  ? 'text-light-error'
                  : 'text-light-secondary'
              }`}
            >
              {hasActiveFilters ? formatINR(filteredTotal) : formatINR(remainingBalance)}
            </p>
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {hasActiveFilters
                ? `${filteredExpenses.length} of ${expenses.length} matched`
                : `${expenses.length} total recorded`}
            </span>
          </div>
          <span className="w-10 h-10 rounded-md bg-success-container text-on-success-container flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[20px]">
              {hasActiveFilters ? 'filter_alt' : 'account_balance_wallet'}
            </span>
          </span>
        </article>

        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between gap-gutter-sm">
          <div className="min-w-0">
            <span className="font-label text-label-md text-light-on-surface-variant">
              Top Category This Month
            </span>
            <p className="font-headline text-headline-md text-light-on-surface tabular-nums truncate">
              {topCategoryEntry.name}
            </p>
            <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
              {topCategoryEntry.total > 0 ? formatINR(topCategoryEntry.total) : 'No spending yet'}
            </span>
          </div>
          <span className="w-10 h-10 rounded-md bg-warning-container text-on-warning-container flex items-center justify-center shrink-0">
            <span className="material-symbols-outlined text-[20px]">{topCategoryEntry.icon}</span>
          </span>
        </article>
      </section>

      {/* Add Expense Form Card */}
      <section
        ref={formCardRef}
        className="bg-light-surface rounded-md border border-light-outline-variant p-5 sm:p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col gap-gutter-md"
      >
        <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
          <div>
            <h2 className="font-headline text-headline-sm text-light-on-surface">Log New Expense</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Saved directly to your account in Cloud Firestore and reflected on your dashboard instantly.
            </p>
          </div>
          <span
            className={`px-3 py-1 rounded-full font-label text-label-md tabular-nums ${
              remainingBalance < 0
                ? 'bg-light-error-container text-light-on-error-container'
                : 'bg-success-container text-on-success-container'
            }`}
          >
            Remaining: {formatINR(remainingBalance)}
          </span>
        </div>

        {formError && (
          <div
            role="alert"
            className="p-3 rounded-md bg-light-error-container text-light-on-error-container flex items-start gap-gutter-xs"
          >
            <span className="material-symbols-outlined text-[18px] mt-0.5 shrink-0">error</span>
            <span className="font-body text-body-sm">{formError}</span>
          </div>
        )}

        <form onSubmit={handleAddExpense} noValidate className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-gutter-md">
          <label className="sm:col-span-2 lg:col-span-4 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Expense Title <span className="text-light-error">*</span>
            </span>
            <input
              ref={titleInputRef}
              type="text"
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (formError) setFormError(null);
              }}
              maxLength={SCHEMA_LIMITS.EXPENSE_TITLE_MAX}
              placeholder="e.g., Campus Canteen Lunch"
              disabled={submitting}
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            />
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Amount (₹) <span className="text-light-error">*</span>
            </span>
            <input
              type="text"
              inputMode="decimal"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="150"
              disabled={submitting}
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            />
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Category <span className="text-light-error">*</span>
            </span>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
              disabled={submitting}
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            >
              {EXPENSE_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Date <span className="text-light-error">*</span>
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                if (formError) setFormError(null);
              }}
              disabled={submitting}
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            />
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Payment Method <span className="text-light-error">*</span>
            </span>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              disabled={submitting}
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            >
              {PAYMENT_METHODS.map((method) => (
                <option key={method} value={method}>
                  {method}
                </option>
              ))}
            </select>
          </label>

          <label className="sm:col-span-2 lg:col-span-9 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">
              Description / Notes <span className="text-light-on-surface-variant font-normal">(Optional)</span>
            </span>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={SCHEMA_LIMITS.EXPENSE_DESC_MAX}
              placeholder="e.g., Split with friends at hostel canteen, receipt saved..."
              disabled={submitting}
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            />
          </label>

          <div className="sm:col-span-2 lg:col-span-3 flex items-end">
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-gutter-xs px-4 py-2.5 rounded-md bg-light-secondary text-light-on-secondary font-label text-label-lg hover:bg-emerald-green transition-colors duration-state-change shadow-sm disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
                {submitting ? 'hourglass_top' : 'check'}
              </span>
              <span>{submitting ? 'Saving Expense...' : 'Save Expense'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Search, Category, Date & Sort Controls */}
      <section className="bg-light-surface rounded-md border border-light-outline-variant p-4 sm:p-5 flex flex-col gap-gutter-md shadow-[0_1px_2px_rgba(20,43,79,0.04)]">
        {/* Top Row: Search + Date Filter + Sort */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-gutter-sm items-center">
          <div className="relative md:col-span-5 flex items-center">
            <span
              className="absolute left-3 text-light-on-surface-variant pointer-events-none flex items-center"
              aria-hidden="true"
            >
              <span className="material-symbols-outlined text-[18px]">search</span>
            </span>
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search title, notes, category, method, or amount..."
              className="w-full pl-10 pr-3.5 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            />
          </div>

          <div className="md:col-span-3">
            <label className="sr-only" htmlFor="expense-date-filter">
              Filter by date
            </label>
            <select
              id="expense-date-filter"
              value={datePreset}
              onChange={(e) => setDatePreset(e.target.value as DateFilterPreset)}
              className="w-full px-3.5 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            >
              <option value="all">All Dates</option>
              <option value="this-month">This Month ({currentMonthLabel})</option>
              <option value="month-year">By Month &amp; Year</option>
              <option value="last-7">Last 7 Days</option>
              <option value="last-30">Last 30 Days</option>
              <option value="custom">Custom Date Range</option>
            </select>
          </div>

          <div className="md:col-span-3">
            <label className="sr-only" htmlFor="expense-sort-select">
              Sort expenses
            </label>
            <select
              id="expense-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="w-full px-3.5 py-2 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            >
              <option value="date-desc">Date: Newest First</option>
              <option value="date-asc">Date: Oldest First</option>
              <option value="amount-desc">Amount: High to Low</option>
              <option value="amount-asc">Amount: Low to High</option>
            </select>
          </div>

          <div className="md:col-span-1 flex justify-end">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="w-full md:w-auto px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-light-primary font-label text-label-sm hover:bg-light-surface-container-low whitespace-nowrap"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {/* Month & Year Historical Navigator */}
        {datePreset === 'month-year' && (
          <div className="flex flex-wrap items-center gap-gutter-xs pt-2 border-t border-light-outline-variant">
            <button
              type="button"
              onClick={() => stepFilterMonth(-1)}
              aria-label="Previous month"
              className="w-9 h-9 rounded border border-light-outline-variant bg-light-surface-container-low text-light-primary hover:bg-light-surface-container-high flex items-center justify-center shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_left</span>
            </button>
            <select
              aria-label="Filter expenses by month"
              value={filterMonth}
              onChange={(e) => setFilterMonth(Number(e.target.value))}
              className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-md focus:border-light-primary focus:outline-none"
            >
              {MONTH_NAMES.map((name, idx) => (
                <option key={name} value={idx + 1}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter expenses by year"
              value={filterYear}
              onChange={(e) => setFilterYear(Number(e.target.value))}
              className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-md tabular-nums focus:border-light-primary focus:outline-none"
            >
              {filterYearOptions.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => stepFilterMonth(1)}
              aria-label="Next month"
              className="w-9 h-9 rounded border border-light-outline-variant bg-light-surface-container-low text-light-primary hover:bg-light-surface-container-high flex items-center justify-center shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">chevron_right</span>
            </button>
            {(filterMonth !== currentMY.month || filterYear !== currentMY.year) && (
              <button
                type="button"
                onClick={() => {
                  setFilterMonth(currentMY.month);
                  setFilterYear(currentMY.year);
                }}
                className="px-3 py-1.5 rounded bg-light-primary-container text-light-primary font-label text-label-sm hover:opacity-90 whitespace-nowrap"
              >
                Current Month
              </button>
            )}
          </div>
        )}

        {/* Custom Date Range Pickers */}
        {datePreset === 'custom' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm pt-1 border-t border-light-outline-variant">
            <label className="flex items-center gap-gutter-sm">
              <span className="font-label text-label-sm text-light-on-surface-variant shrink-0">From</span>
              <input
                type="date"
                value={customStartDate}
                onChange={(e) => setCustomStartDate(e.target.value)}
                className="flex-1 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-sm tabular-nums focus:border-light-primary focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-gutter-sm">
              <span className="font-label text-label-sm text-light-on-surface-variant shrink-0">To</span>
              <input
                type="date"
                value={customEndDate}
                onChange={(e) => setCustomEndDate(e.target.value)}
                className="flex-1 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-sm tabular-nums focus:border-light-primary focus:outline-none"
              />
            </label>
          </div>
        )}

        {/* Category Filter Chips */}
        <div
          className="flex flex-wrap items-center gap-gutter-xs pt-2 border-t border-light-outline-variant"
          role="group"
          aria-label="Filter by category"
        >
          {(['All', ...EXPENSE_CATEGORIES] as const).map((cat) => {
            const active = activeCategory === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={
                  active
                    ? 'px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-md whitespace-nowrap transition-colors'
                    : 'px-3 py-1.5 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:text-light-primary font-label text-label-md whitespace-nowrap transition-colors'
                }
              >
                {cat}
              </button>
            );
          })}
        </div>
      </section>

      {/* Transaction History Table */}
      <section className="flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
            Showing <strong className="text-light-on-surface">{filteredExpenses.length}</strong> of{' '}
            <strong className="text-light-on-surface">{expenses.length}</strong>{' '}
            {expenses.length === 1 ? 'expense' : 'expenses'}
          </span>
          <span className="font-label text-label-md text-light-primary tabular-nums">
            Subtotal: {formatINR(filteredTotal)}
          </span>
        </div>

        <div className="bg-light-surface rounded-md border border-light-outline-variant overflow-x-auto shadow-[0_1px_3px_rgba(20,43,79,0.06)]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant bg-light-surface-container-low">
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant">
                  Expense
                </th>
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant">
                  Category
                </th>
                <th scope="col" className="hidden md:table-cell py-3 px-4 font-label text-label-md text-light-on-surface-variant">
                  Date &amp; Method
                </th>
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant text-right">
                  Amount
                </th>
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant text-right">
                  Actions
                </th>
              </tr>
            </thead>
            {filteredExpenses.length > 0 && (
              <tbody className="divide-y divide-light-outline-variant">
                {filteredExpenses.map((exp) => {
                  const style = CATEGORY_STYLE[exp.category] || CATEGORY_STYLE.Others;
                  return (
                    <tr
                      key={exp.id}
                      onClick={() => setViewingExpense(exp)}
                      className="hover:bg-light-surface-container-low transition-colors duration-state-change cursor-pointer"
                    >
                      <td className="py-3.5 px-3 sm:px-4 max-w-[260px]">
                        <div className="flex items-center gap-gutter-sm">
                          <span
                            className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${style.iconWrapClass}`}
                          >
                            <span className="material-symbols-outlined text-[18px]">{style.icon}</span>
                          </span>
                          <div className="flex flex-col min-w-0">
                            <span className="font-label text-label-md text-light-on-surface truncate">
                              {exp.title}
                            </span>
                            <span className="font-body text-body-sm text-light-on-surface-variant truncate">
                              {exp.description || `${formatDateShort(exp.date)} • ${exp.paymentMethod}`}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 sm:px-4">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-label text-label-md whitespace-nowrap ${style.badgeClass}`}
                        >
                          {exp.category}
                        </span>
                      </td>
                      <td className="hidden md:table-cell py-3.5 px-4 font-body text-body-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span>{formatDateShort(exp.date)}</span>
                          <span aria-hidden="true">•</span>
                          <span className="inline-flex items-center gap-1 text-light-on-surface font-medium">
                            <span className="material-symbols-outlined text-[15px] text-light-primary">
                              {PAYMENT_METHOD_ICON[exp.paymentMethod] || 'payments'}
                            </span>
                            {exp.paymentMethod}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-3 sm:px-4 font-label text-label-lg text-light-on-surface text-right tabular-nums whitespace-nowrap">
                        {formatINR(exp.amount)}
                      </td>
                      <td
                        className="py-3.5 px-3 sm:px-4 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => setViewingExpense(exp)}
                            aria-label={`View details for ${exp.title}`}
                            title="View details"
                            className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-high hover:text-light-primary transition-colors"
                          >
                            <span className="material-symbols-outlined text-[18px]">visibility</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(exp)}
                            aria-label={`Edit ${exp.title}`}
                            title="Edit expense"
                            className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-high hover:text-light-primary transition-colors"
                          >
                            <span className="material-symbols-outlined text-[18px]">edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openDeleteModal(exp)}
                            aria-label={`Delete ${exp.title}`}
                            title="Delete expense"
                            className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-error-container hover:text-light-on-error-container transition-colors"
                          >
                            <span className="material-symbols-outlined text-[18px]">delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            )}
          </table>

          {/* Empty State */}
          {filteredExpenses.length === 0 && (
            <div className="p-10 text-center flex flex-col items-center justify-center gap-gutter-sm">
              <span className="w-12 h-12 rounded-full bg-light-surface-container-low text-light-on-surface-variant flex items-center justify-center">
                <span className="material-symbols-outlined text-[24px]">receipt_long</span>
              </span>
              <h3 className="font-title text-title-md text-light-on-surface">
                {expenses.length === 0 ? 'No expenses recorded yet' : 'No matching expenses'}
              </h3>
              <p className="font-body text-body-sm text-light-on-surface-variant max-w-md">
                {expenses.length === 0
                  ? 'Use the form above to record your first expense. Your dashboard totals and charts will update immediately.'
                  : 'Try adjusting your search query, category filter, or date range.'}
              </p>
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="mt-1 px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary"
                >
                  Clear All Filters
                </button>
              )}
            </div>
          )}
        </div>
      </section>

      {/* View Expense Details Modal */}
      {viewingExpense && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => setViewingExpense(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="expense-detail-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-md p-6 flex flex-col gap-gutter-md"
          >
            <div className="flex items-start justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-sm min-w-0">
                <span
                  className={`w-11 h-11 rounded-md flex items-center justify-center shrink-0 ${
                    (CATEGORY_STYLE[viewingExpense.category] || CATEGORY_STYLE.Others).iconWrapClass
                  }`}
                >
                  <span className="material-symbols-outlined text-[22px]">
                    {(CATEGORY_STYLE[viewingExpense.category] || CATEGORY_STYLE.Others).icon}
                  </span>
                </span>
                <div className="min-w-0">
                  <h2
                    id="expense-detail-heading"
                    className="font-headline text-headline-sm text-light-on-surface truncate"
                  >
                    {viewingExpense.title}
                  </h2>
                  <span
                    className={`inline-block mt-0.5 px-2.5 py-0.5 rounded-full font-label text-label-sm ${
                      (CATEGORY_STYLE[viewingExpense.category] || CATEGORY_STYLE.Others).badgeClass
                    }`}
                  >
                    {viewingExpense.category}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewingExpense(null)}
                aria-label="Close expense details"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between">
              <span className="font-label text-label-md text-light-on-surface-variant">Amount Paid</span>
              <span className="font-headline text-headline-md text-light-primary tabular-nums">
                {formatINR(viewingExpense.amount)}
              </span>
            </div>

            <dl className="grid grid-cols-2 gap-gutter-md">
              <div className="flex flex-col gap-0.5">
                <dt className="font-label text-label-sm text-light-on-surface-variant">Date</dt>
                <dd className="font-body text-body-md text-light-on-surface tabular-nums">
                  {formatDateShort(viewingExpense.date)}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5">
                <dt className="font-label text-label-sm text-light-on-surface-variant">Payment Method</dt>
                <dd className="font-body text-body-md text-light-on-surface inline-flex items-center gap-1">
                  <span className="material-symbols-outlined text-[16px] text-light-primary">
                    {PAYMENT_METHOD_ICON[viewingExpense.paymentMethod] || 'payments'}
                  </span>
                  {viewingExpense.paymentMethod}
                </dd>
              </div>
              <div className="col-span-2 flex flex-col gap-0.5">
                <dt className="font-label text-label-sm text-light-on-surface-variant">Description / Notes</dt>
                <dd className="font-body text-body-md text-light-on-surface text-pretty">
                  {viewingExpense.description ? viewingExpense.description : 'No additional notes recorded.'}
                </dd>
              </div>
            </dl>

            <div className="flex items-center justify-between gap-gutter-sm pt-3 border-t border-light-outline-variant">
              <button
                type="button"
                onClick={() => openDeleteModal(viewingExpense)}
                className="px-3.5 py-2 rounded text-light-error hover:bg-light-error-container/50 font-label text-label-md inline-flex items-center gap-1 transition-colors"
              >
                <span className="material-symbols-outlined text-[18px]">delete</span>
                <span>Delete</span>
              </button>
              <div className="flex items-center gap-gutter-xs">
                <button
                  type="button"
                  onClick={() => setViewingExpense(null)}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(viewingExpense)}
                  className="px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary inline-flex items-center gap-1"
                >
                  <span className="material-symbols-outlined text-[16px]">edit</span>
                  <span>Edit</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Expense Modal */}
      {editingExpense && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !savingEdit && setEditingExpense(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-expense-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-md p-6 flex flex-col gap-gutter-md max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h2 id="edit-expense-heading" className="font-headline text-headline-sm text-light-on-surface">
                Edit Expense
              </h2>
              <button
                type="button"
                onClick={() => setEditingExpense(null)}
                disabled={savingEdit}
                aria-label="Close edit dialog"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {editError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-light-error-container text-light-on-error-container flex items-start gap-gutter-xs"
              >
                <span className="material-symbols-outlined text-[18px] mt-0.5 shrink-0">error</span>
                <span className="font-body text-body-sm">{editError}</span>
              </div>
            )}

            <form onSubmit={handleSaveEdit} noValidate className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">
                  Expense Title <span className="text-light-error">*</span>
                </span>
                <input
                  type="text"
                  value={editTitle}
                  onChange={(e) => {
                    setEditTitle(e.target.value);
                    if (editError) setEditError(null);
                  }}
                  maxLength={SCHEMA_LIMITS.EXPENSE_TITLE_MAX}
                  disabled={savingEdit}
                  required
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                />
              </label>

              <div className="grid grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Amount (₹) <span className="text-light-error">*</span>
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={editAmount}
                    onChange={(e) => {
                      setEditAmount(e.target.value);
                      if (editError) setEditError(null);
                    }}
                    disabled={savingEdit}
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Category <span className="text-light-error">*</span>
                  </span>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as ExpenseCategory)}
                    disabled={savingEdit}
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div className="grid grid-cols-2 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Date <span className="text-light-error">*</span>
                  </span>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => {
                      setEditDate(e.target.value);
                      if (editError) setEditError(null);
                    }}
                    disabled={savingEdit}
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  />
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Payment Method <span className="text-light-error">*</span>
                  </span>
                  <select
                    value={editMethod}
                    onChange={(e) => setEditMethod(e.target.value as PaymentMethod)}
                    disabled={savingEdit}
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  >
                    {PAYMENT_METHODS.map((method) => (
                      <option key={method} value={method}>
                        {method}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">
                  Description / Notes <span className="text-light-on-surface-variant font-normal">(Optional)</span>
                </span>
                <textarea
                  rows={3}
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  maxLength={SCHEMA_LIMITS.EXPENSE_DESC_MAX}
                  disabled={savingEdit}
                  placeholder="Optional notes about this expense..."
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none resize-none"
                />
              </label>

              <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setEditingExpense(null)}
                  disabled={savingEdit}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-5 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary disabled:opacity-60"
                >
                  {savingEdit ? 'Updating...' : 'Update Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deletingExpense && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !deletingBusy && setDeletingExpense(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-expense-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-sm p-6 flex flex-col gap-gutter-md"
          >
            <div className="flex items-start gap-gutter-sm">
              <span className="w-10 h-10 rounded-full bg-light-error-container text-light-on-error-container flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">delete_forever</span>
              </span>
              <div className="flex flex-col gap-1">
                <h2 id="delete-expense-heading" className="font-headline text-headline-sm text-light-on-surface">
                  Delete Expense?
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant text-pretty">
                  Remove <strong className="text-light-on-surface">{deletingExpense.title}</strong> (
                  {formatINR(deletingExpense.amount)}) from your Cloud Firestore records? This cannot be undone.
                </p>
              </div>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-light-error-container text-light-on-error-container font-body text-body-sm"
              >
                {deleteError}
              </div>
            )}

            <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
              <button
                type="button"
                onClick={() => setDeletingExpense(null)}
                disabled={deletingBusy}
                className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingBusy}
                className="px-4 py-2 rounded bg-light-error text-light-on-error font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                {deletingBusy ? 'Deleting...' : 'Delete Expense'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
