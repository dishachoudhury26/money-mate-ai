import React, { useEffect, useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import {
  CategoryBudgetMap,
  EXPENSE_CATEGORIES,
  ExpenseCategory,
  MonthlyBudget,
} from '../types';
import {
  BudgetHealthStatus,
  computeMonthlyBudgetMetrics,
  createEmptyCategoryBudgets,
  formatBudgetId,
  formatMonthYearLabel,
  formatShortMonthYearLabel,
  getCurrentMonthYear,
  getExpensesForMonth,
  MONTH_NAMES,
  roundCurrency,
  sumCategoryBudgets,
} from '../utils/budgetAnalytics';
import { formatINR } from '../utils/formatters';

const CATEGORY_UI: Record<
  ExpenseCategory,
  { icon: string; color: string; iconWrapClass: string }
> = {
  Food: {
    icon: 'restaurant',
    color: '#142B4F',
    iconWrapClass: 'bg-light-primary-container text-light-primary',
  },
  Transport: {
    icon: 'directions_bus',
    color: '#16A36A',
    iconWrapClass: 'bg-success-container text-on-success-container',
  },
  Education: {
    icon: 'school',
    color: '#234375',
    iconWrapClass: 'bg-light-tertiary-container text-light-on-tertiary-container',
  },
  Shopping: {
    icon: 'shopping_bag',
    color: '#D97706',
    iconWrapClass: 'bg-warning-container text-on-warning-container',
  },
  Entertainment: {
    icon: 'movie',
    color: '#475569',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
  },
  Healthcare: {
    icon: 'medical_services',
    color: '#0D9488',
    iconWrapClass: 'bg-success-container text-light-secondary',
  },
  Others: {
    icon: 'category',
    color: '#64748B',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
  },
};

function getStatusVisuals(status: BudgetHealthStatus) {
  switch (status) {
    case 'exceeded':
      return {
        label: 'Exceeded',
        badgeClass: 'bg-light-error-container text-light-on-error-container',
        barClass: 'bg-light-error',
        barHex: '#DC2626',
        borderClass: 'border-light-error',
        textClass: 'text-light-error',
        icon: 'error',
      };
    case 'critical-90':
      return {
        label: '90%+ Critical',
        badgeClass: 'bg-light-error-container text-light-on-error-container',
        barClass: 'bg-light-error',
        barHex: '#EA580C',
        borderClass: 'border-light-error/70',
        textClass: 'text-light-error',
        icon: 'warning',
      };
    case 'warning-75':
      return {
        label: '75%+ Warning',
        badgeClass: 'bg-warning-container text-on-warning-container',
        barClass: 'bg-warning',
        barHex: '#D97706',
        borderClass: 'border-warning',
        textClass: 'text-on-warning-container',
        icon: 'warning',
      };
    case 'unbudgeted':
      return {
        label: 'No Limit',
        badgeClass: 'bg-light-surface-container-low text-light-on-surface-variant',
        barClass: 'bg-light-outline',
        barHex: '#94A3B8',
        borderClass: 'border-light-outline-variant',
        textClass: 'text-light-on-surface-variant',
        icon: 'remove_circle_outline',
      };
    case 'healthy':
    default:
      return {
        label: 'On Track',
        badgeClass: 'bg-success-container text-on-success-container',
        barClass: 'bg-emerald-green',
        barHex: '#16A36A',
        borderClass: 'border-light-outline-variant',
        textClass: 'text-light-secondary',
        icon: 'check_circle',
      };
  }
}

type CategoryDraftStrings = Record<ExpenseCategory, string>;

interface ParsedCurrencyField {
  empty: boolean;
  valid: boolean;
  value: number;
}

function parseCurrencyField(raw: string): ParsedCurrencyField {
  const cleaned = raw.replace(/[₹,\s]/g, '');
  if (cleaned === '') {
    return { empty: true, valid: true, value: 0 };
  }
  if (!/^\d*\.?\d+$/.test(cleaned)) {
    return { empty: false, valid: false, value: NaN };
  }
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) {
    return { empty: false, valid: false, value: NaN };
  }
  return { empty: false, valid: true, value: roundCurrency(num) };
}

function createBlankCategoryDrafts(): CategoryDraftStrings {
  const out = {} as CategoryDraftStrings;
  for (const cat of EXPENSE_CATEGORIES) {
    out[cat] = '';
  }
  return out;
}

function categoryMapToStrings(map: CategoryBudgetMap): CategoryDraftStrings {
  const out = {} as CategoryDraftStrings;
  for (const cat of EXPENSE_CATEGORIES) {
    const val = Number(map[cat]);
    out[cat] = Number.isFinite(val) && val > 0 ? String(roundCurrency(val)) : '';
  }
  return out;
}

export const BudgetPlannerScreen: React.FC = () => {
  const {
    profile,
    expenses,
    monthlyBudgets,
    budgetsLoading,
    budgetsError,
    createMonthlyBudget,
    updateMonthlyBudget,
    updateCategoryBudgetLimit,
    deleteMonthlyBudget,
  } = useFinance();

  const currentMY = useMemo(() => getCurrentMonthYear(), []);
  const [selectedYear, setSelectedYear] = useState<number>(currentMY.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(currentMY.month);
  const [feedbackBanner, setFeedbackBanner] = useState<string | null>(null);

  // Full Create / Edit Monthly Budget Modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingBudgetId, setEditingBudgetId] = useState<string | null>(null);
  const [draftMonth, setDraftMonth] = useState<number>(currentMY.month);
  const [draftYear, setDraftYear] = useState<number>(currentMY.year);
  const [draftTotal, setDraftTotal] = useState<string>('');
  const [draftCategories, setDraftCategories] = useState<CategoryDraftStrings>(() =>
    createBlankCategoryDrafts(),
  );
  const [modalError, setModalError] = useState<string | null>(null);
  const [savingModal, setSavingModal] = useState(false);

  // Independent Category Limit Edit Modal state
  const [editingCategory, setEditingCategory] = useState<ExpenseCategory | null>(null);
  const [catLimitInput, setCatLimitInput] = useState<string>('');
  const [autoRaiseTotal, setAutoRaiseTotal] = useState<boolean>(false);
  const [catModalError, setCatModalError] = useState<string | null>(null);
  const [savingCatLimit, setSavingCatLimit] = useState(false);

  // Delete Monthly Budget Confirmation Modal state
  const [confirmDeleteBudget, setConfirmDeleteBudget] = useState<MonthlyBudget | null>(null);
  const [deletingBudget, setDeletingBudget] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (!feedbackBanner) return;
    const timer = window.setTimeout(() => setFeedbackBanner(null), 4500);
    return () => window.clearTimeout(timer);
  }, [feedbackBanner]);

  const selectedBudgetId = formatBudgetId(selectedYear, selectedMonth);
  const selectedMonthLabel = formatMonthYearLabel(selectedYear, selectedMonth);

  const activeBudget = useMemo(
    () => monthlyBudgets.find((b) => b.id === selectedBudgetId) ?? null,
    [monthlyBudgets, selectedBudgetId],
  );

  const selectedMonthExpenses = useMemo(
    () => getExpensesForMonth(expenses, selectedYear, selectedMonth),
    [expenses, selectedYear, selectedMonth],
  );

  const selectedMonthRawSpent = useMemo(
    () => roundCurrency(selectedMonthExpenses.reduce((sum, e) => sum + e.amount, 0)),
    [selectedMonthExpenses],
  );

  const metrics = useMemo(
    () => (activeBudget ? computeMonthlyBudgetMetrics(activeBudget, expenses) : null),
    [activeBudget, expenses],
  );

  const historicalSummaries = useMemo(
    () => monthlyBudgets.map((b) => computeMonthlyBudgetMetrics(b, expenses)),
    [monthlyBudgets, expenses],
  );

  const yearOptions = useMemo(() => {
    const years = new Set<number>([
      currentMY.year - 3,
      currentMY.year - 2,
      currentMY.year - 1,
      currentMY.year,
      currentMY.year + 1,
      currentMY.year + 2,
      selectedYear,
    ]);
    for (const b of monthlyBudgets) {
      years.add(b.year);
    }
    return Array.from(years).sort((a, b) => b - a);
  }, [currentMY.year, selectedYear, monthlyBudgets]);

  const stepMonth = (delta: number) => {
    const dt = new Date(selectedYear, selectedMonth - 1 + delta, 1);
    setSelectedYear(dt.getFullYear());
    setSelectedMonth(dt.getMonth() + 1);
  };

  const openCreateModal = (copyFrom?: MonthlyBudget | null) => {
    setModalError(null);
    setEditingBudgetId(null);
    setDraftMonth(selectedMonth);
    setDraftYear(selectedYear);
    if (copyFrom) {
      setDraftTotal(String(copyFrom.totalBudget));
      setDraftCategories(categoryMapToStrings(copyFrom.categoryBudgets));
    } else {
      const suggestedTotal =
        profile?.monthlyAllowance && profile.monthlyAllowance > 0
          ? String(profile.monthlyAllowance)
          : '';
      setDraftTotal(suggestedTotal);
      setDraftCategories(createBlankCategoryDrafts());
    }
    setModalMode('create');
  };

  const openEditModal = (budget: MonthlyBudget) => {
    setModalError(null);
    setEditingBudgetId(budget.id);
    setDraftMonth(budget.month);
    setDraftYear(budget.year);
    setDraftTotal(String(budget.totalBudget));
    setDraftCategories(categoryMapToStrings(budget.categoryBudgets));
    setModalMode('edit');
  };

  // Live allocation feedback inside Create / Edit modal
  const draftAllocationSummary = useMemo(() => {
    const parsedTotal = parseCurrencyField(draftTotal);
    const validTotal =
      !parsedTotal.empty && parsedTotal.valid && parsedTotal.value > 0 ? parsedTotal.value : 0;
    let allocated = 0;
    for (const cat of EXPENSE_CATEGORIES) {
      const parsed = parseCurrencyField(draftCategories[cat]);
      if (parsed.valid && parsed.value > 0) {
        allocated += parsed.value;
      }
    }
    allocated = roundCurrency(allocated);
    const diff = roundCurrency(validTotal - allocated);
    return { validTotal, allocated, diff };
  }, [draftTotal, draftCategories]);

  const handleMatchTotalToCategories = () => {
    if (draftAllocationSummary.allocated > 0) {
      setDraftTotal(String(draftAllocationSummary.allocated));
      setModalError(null);
    }
  };

  const handleAutoDistribute = () => {
    const parsedTotal = parseCurrencyField(draftTotal);
    if (parsedTotal.empty || !parsedTotal.valid || parsedTotal.value <= 0) {
      setModalError('Enter a positive total monthly budget before auto-distributing.');
      return;
    }
    const total = parsedTotal.value;
    // Student-friendly default weights summing to 100%
    const weights: Record<ExpenseCategory, number> = {
      Food: 0.25,
      Transport: 0.125,
      Education: 0.25,
      Shopping: 0.125,
      Entertainment: 0.125,
      Healthcare: 0.075,
      Others: 0.05,
    };
    const next = {} as CategoryDraftStrings;
    let running = 0;
    for (let i = 0; i < EXPENSE_CATEGORIES.length; i++) {
      const cat = EXPENSE_CATEGORIES[i];
      if (i === EXPENSE_CATEGORIES.length - 1) {
        next[cat] = String(Math.max(0, roundCurrency(total - running)));
      } else {
        const share = Math.floor(total * weights[cat]);
        running += share;
        next[cat] = String(share);
      }
    }
    setDraftCategories(next);
    setModalError(null);
  };

  const handleSaveMonthlyBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingModal) return;
    setModalError(null);

    const parsedTotal = parseCurrencyField(draftTotal);
    if (parsedTotal.empty || !parsedTotal.valid || parsedTotal.value <= 0) {
      setModalError('Total monthly budget must be a valid amount greater than ₹0.');
      return;
    }
    if (parsedTotal.value > 10000000) {
      setModalError('Total monthly budget cannot exceed ₹1,00,00,000.');
      return;
    }

    const parsedCategories = createEmptyCategoryBudgets();
    for (const cat of EXPENSE_CATEGORIES) {
      const parsed = parseCurrencyField(draftCategories[cat]);
      if (!parsed.valid) {
        setModalError(
          `${cat} budget contains an invalid number ("${draftCategories[cat].trim()}"). Enter digits only, e.g. 1000.`,
        );
        return;
      }
      if (parsed.value > 10000000) {
        setModalError(`${cat} budget cannot exceed ₹1,00,00,000.`);
        return;
      }
      parsedCategories[cat] = parsed.value;
    }

    const allocatedSum = sumCategoryBudgets(parsedCategories);
    const cleanTotal = parsedTotal.value;
    if (allocatedSum <= 0) {
      setModalError(
        'Please allocate your category limits below (or click "Auto-Split Total") before saving so category budgets are not saved as ₹0.',
      );
      return;
    }
    if (allocatedSum > cleanTotal) {
      setModalError(
        `Category limits sum to ${formatINR(allocatedSum)}, which exceeds your ${formatINR(cleanTotal)} monthly limit by ${formatINR(allocatedSum - cleanTotal)}. Reduce a category or raise the total budget.`,
      );
      return;
    }

    const targetId = formatBudgetId(draftYear, draftMonth);
    if (modalMode === 'create' && monthlyBudgets.some((b) => b.id === targetId)) {
      setModalError(
        `A budget for ${formatMonthYearLabel(draftYear, draftMonth)} already exists. Select that month and edit it instead of creating a duplicate.`,
      );
      return;
    }

    const payloadCategories: CategoryBudgetMap = {
      Food: parsedCategories.Food,
      Transport: parsedCategories.Transport,
      Education: parsedCategories.Education,
      Shopping: parsedCategories.Shopping,
      Entertainment: parsedCategories.Entertainment,
      Healthcare: parsedCategories.Healthcare,
      Others: parsedCategories.Others,
    };

    setSavingModal(true);
    try {
      if (modalMode === 'edit') {
        const targetEditId = editingBudgetId ?? activeBudget?.id;
        if (!targetEditId) {
          throw new Error('Could not determine which monthly budget to update. Please close and reopen Edit Budget.');
        }
        await updateMonthlyBudget(targetEditId, {
          totalBudget: cleanTotal,
          categoryBudgets: payloadCategories,
        });
        setFeedbackBanner(
          `Updated ${formatMonthYearLabel(draftYear, draftMonth)} budget (${formatINR(cleanTotal)} total • ${formatINR(allocatedSum)} allocated across categories).`,
        );
      } else {
        await createMonthlyBudget({
          month: draftMonth,
          year: draftYear,
          totalBudget: cleanTotal,
          categoryBudgets: payloadCategories,
        });
        setSelectedMonth(draftMonth);
        setSelectedYear(draftYear);
        setFeedbackBanner(
          `Created ${formatMonthYearLabel(draftYear, draftMonth)} monthly budget (${formatINR(cleanTotal)} total • ${formatINR(allocatedSum)} allocated across categories).`,
        );
      }
      setEditingBudgetId(null);
      setModalMode(null);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to save monthly budget. Please try again.');
    } finally {
      setSavingModal(false);
    }
  };

  const openCategoryLimitModal = (category: ExpenseCategory) => {
    if (!activeBudget) return;
    setEditingCategory(category);
    const currentVal = activeBudget.categoryBudgets[category] ?? 0;
    setCatLimitInput(currentVal > 0 ? String(currentVal) : '');
    setAutoRaiseTotal(false);
    setCatModalError(null);
  };

  const categoryEditPreview = useMemo(() => {
    if (!activeBudget || !editingCategory) return null;
    const otherCategoriesSum = roundCurrency(
      sumCategoryBudgets(activeBudget.categoryBudgets) -
        (activeBudget.categoryBudgets[editingCategory] ?? 0),
    );
    const maxWithoutRaising = roundCurrency(Math.max(0, activeBudget.totalBudget - otherCategoriesSum));
    const parsed = parseCurrencyField(catLimitInput);
    const validNum = parsed.valid ? parsed.value : 0;
    const nextSum = roundCurrency(otherCategoriesSum + validNum);
    const excess = roundCurrency(Math.max(0, nextSum - activeBudget.totalBudget));
    return { otherCategoriesSum, maxWithoutRaising, nextSum, excess };
  }, [activeBudget, editingCategory, catLimitInput]);

  const handleSaveCategoryLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBudget || !editingCategory || savingCatLimit) return;
    setCatModalError(null);

    const parsed = parseCurrencyField(catLimitInput);
    if (!parsed.valid) {
      setCatModalError(`Please enter a valid ${editingCategory} limit using digits only (e.g. 1000).`);
      return;
    }
    if (parsed.value > 10000000) {
      setCatModalError('Category budget cannot exceed ₹1,00,00,000.');
      return;
    }

    if (categoryEditPreview && categoryEditPreview.nextSum <= 0) {
      setCatModalError(
        'At least one category must have a limit greater than ₹0 so total category allocations are not ₹0.',
      );
      return;
    }

    if (categoryEditPreview && categoryEditPreview.excess > 0 && !autoRaiseTotal) {
      setCatModalError(
        `This pushes total category allocations to ${formatINR(categoryEditPreview.nextSum)}, which is ${formatINR(categoryEditPreview.excess)} above your ${formatINR(activeBudget.totalBudget)} monthly budget. Lower the limit or enable automatic total adjustment below.`,
      );
      return;
    }

    setSavingCatLimit(true);
    try {
      await updateCategoryBudgetLimit(activeBudget.id, editingCategory, parsed.value, autoRaiseTotal);
      setFeedbackBanner(
        `Updated ${editingCategory} limit to ${formatINR(parsed.value)} for ${selectedMonthLabel}.`,
      );
      setEditingCategory(null);
    } catch (err) {
      setCatModalError(err instanceof Error ? err.message : 'Unable to update category limit.');
    } finally {
      setSavingCatLimit(false);
    }
  };

  const handleConfirmDeleteBudget = async () => {
    if (!confirmDeleteBudget || deletingBudget) return;
    setDeletingBudget(true);
    setDeleteError(null);
    try {
      const label = formatMonthYearLabel(confirmDeleteBudget.year, confirmDeleteBudget.month);
      await deleteMonthlyBudget(confirmDeleteBudget.id);
      setConfirmDeleteBudget(null);
      setFeedbackBanner(`Deleted ${label} monthly budget.`);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete monthly budget.');
    } finally {
      setDeletingBudget(false);
    }
  };

  // Donut chart math for Utilization & Remaining Capacity
  const donutCircumference = 2 * Math.PI * 52;
  const utilizationBarWidth = metrics ? Math.min(100, Math.max(0, metrics.utilizationPct)) : 0;
  const donutStrokeLength = metrics
    ? (Math.min(100, Math.max(0, metrics.utilizationExactPct)) / 100) * donutCircumference
    : 0;
  const overallVisuals = metrics ? getStatusVisuals(metrics.overallStatus) : getStatusVisuals('healthy');

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-7xl w-full mx-auto flex flex-col gap-gutter-lg">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface tracking-tight">
            Budget Planner
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Plan monthly spending limits across all 7 categories with live Firestore expense tracking and historical insights.
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm">
          {activeBudget ? (
            <>
              <button
                type="button"
                onClick={() => openEditModal(activeBudget)}
                className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-gutter-xs px-4 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors shadow-sm whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]">edit</span>
                <span>Edit Budget</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setDeleteError(null);
                  setConfirmDeleteBudget(activeBudget);
                }}
                aria-label={`Delete ${selectedMonthLabel} budget`}
                className="min-h-[44px] inline-flex items-center justify-center gap-gutter-xs px-3.5 py-2.5 rounded-md border border-light-outline-variant bg-light-surface text-light-error font-label text-label-md hover:bg-light-error-container/40 transition-colors whitespace-nowrap"
              >
                <span className="material-symbols-outlined text-[18px]">delete</span>
                <span className="hidden sm:inline">Delete</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => openCreateModal(null)}
              className="min-h-[44px] w-full sm:w-auto inline-flex items-center justify-center gap-gutter-xs px-5 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors shadow-sm shrink-0"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Create Monthly Budget</span>
            </button>
          )}
        </div>
      </div>

      {/* Status & Error Banners */}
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
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-emerald-green/15"
          >
            <span className="material-symbols-outlined text-[16px]">close</span>
          </button>
        </div>
      )}

      {budgetsError && (
        <div
          role="alert"
          className="p-3.5 rounded-md bg-light-error-container text-light-on-error-container flex items-center gap-gutter-sm"
        >
          <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
          <span className="font-body text-body-sm">{budgetsError}</span>
        </div>
      )}

      {/* Month & Year Switcher + Saved Historical Months Bar */}
      <section className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04)] flex flex-col gap-gutter-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-xs">
            <button
              type="button"
              onClick={() => stepMonth(-1)}
              aria-label="Previous month"
              className="w-10 h-10 rounded border border-light-outline-variant bg-light-surface-container-low text-light-primary hover:bg-light-surface-container-high flex items-center justify-center transition-colors shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]">chevron_left</span>
            </button>

            <div className="flex items-center gap-gutter-xs flex-1 sm:flex-none">
              <select
                aria-label="Select budget month"
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(Number(e.target.value))}
                className="flex-1 sm:w-40 px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-md focus:border-light-primary focus:outline-none"
              >
                {MONTH_NAMES.map((name, idx) => (
                  <option key={name} value={idx + 1}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Select budget year"
                value={selectedYear}
                onChange={(e) => setSelectedYear(Number(e.target.value))}
                className="w-24 px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-label text-label-md tabular-nums focus:border-light-primary focus:outline-none"
              >
                {yearOptions.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => stepMonth(1)}
              aria-label="Next month"
              className="w-10 h-10 rounded border border-light-outline-variant bg-light-surface-container-low text-light-primary hover:bg-light-surface-container-high flex items-center justify-center transition-colors shrink-0"
            >
              <span className="material-symbols-outlined text-[20px]">chevron_right</span>
            </button>

            {(selectedMonth !== currentMY.month || selectedYear !== currentMY.year) && (
              <button
                type="button"
                onClick={() => {
                  setSelectedMonth(currentMY.month);
                  setSelectedYear(currentMY.year);
                }}
                className="px-3 py-2 rounded bg-light-primary-container text-light-primary font-label text-label-sm hover:opacity-90 whitespace-nowrap"
              >
                Current Month
              </button>
            )}
          </div>

          <div className="flex items-center gap-gutter-xs flex-wrap">
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Saved budgets:
            </span>
            {monthlyBudgets.length > 0 ? (
              monthlyBudgets.slice(0, 6).map((b) => {
                const isSelected = b.id === selectedBudgetId;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => {
                      setSelectedYear(b.year);
                      setSelectedMonth(b.month);
                    }}
                    className={
                      isSelected
                        ? 'px-3 py-1 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm whitespace-nowrap'
                        : 'px-3 py-1 rounded-full bg-light-surface-container-low text-light-on-surface-variant hover:text-light-primary font-label text-label-sm whitespace-nowrap transition-colors'
                    }
                  >
                    {formatShortMonthYearLabel(b.year, b.month)}
                  </button>
                );
              })
            ) : (
              <span className="font-body text-body-sm text-light-on-surface-variant">None yet</span>
            )}
          </div>
        </div>
      </section>

      {/* Loading Skeleton */}
      {budgetsLoading && (
        <section className="bg-light-surface rounded-md border border-light-outline-variant p-8 flex items-center justify-center gap-gutter-sm">
          <span className="material-symbols-outlined text-[22px] text-light-primary animate-spin">
            progress_activity
          </span>
          <span className="font-body text-body-md text-light-on-surface-variant">
            Syncing monthly budgets from Cloud Firestore...
          </span>
        </section>
      )}

      {/* Active Budget View */}
      {!budgetsLoading && activeBudget && metrics && (
        <>
          {/* Recovery Banner if an existing budget has ₹0 allocated across all 7 categories */}
          {activeBudget.totalBudget > 0 && metrics.allocatedTotal === 0 && (
            <section
              role="alert"
              className="p-4 rounded-md bg-warning-container text-on-warning-container border border-warning/50 flex flex-wrap items-center justify-between gap-gutter-sm"
            >
              <div className="flex items-start gap-gutter-xs min-w-0">
                <span className="material-symbols-outlined text-[20px] mt-0.5 shrink-0">warning</span>
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-md">
                    Category budgets are currently ₹0 for {selectedMonthLabel}
                  </span>
                  <span className="font-body text-body-sm opacity-90">
                    Your total limit is {formatINR(activeBudget.totalBudget)}, but no category limits are allocated yet. Allocate all 7 categories now to enable category tracking and warnings.
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => openEditModal(activeBudget)}
                className="px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary whitespace-nowrap shrink-0"
              >
                Allocate Categories Now
              </button>
            </section>
          )}

          {/* Smart Budget Warnings Section (Deduplicated) */}
          {metrics.warnings.length > 0 ? (
            <section aria-label="Smart Budget Warnings" className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-title text-title-md text-light-on-surface flex items-center gap-1.5">
                  <span className="material-symbols-outlined text-[20px] text-light-error">
                    notifications_active
                  </span>
                  <span>Smart Budget Warnings ({metrics.warnings.length})</span>
                </h2>
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Live thresholds: 75% • 90% • 100%+
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-sm">
                {metrics.warnings.map((w) => {
                  const isHigh = w.severity === 'exceeded' || w.severity === 'critical-90';
                  const toneClass =
                    w.severity === 'exceeded'
                      ? 'bg-light-error-container text-light-on-error-container border-light-error/40'
                      : w.severity === 'critical-90'
                        ? 'bg-light-error-container/75 text-light-on-error-container border-light-error/30'
                        : 'bg-warning-container text-on-warning-container border-warning/40';
                  return (
                    <div
                      key={w.id}
                      role="alert"
                      className={`p-3.5 rounded-md border flex items-start justify-between gap-gutter-sm ${toneClass}`}
                    >
                      <div className="flex items-start gap-gutter-xs min-w-0">
                        <span className="material-symbols-outlined text-[20px] mt-0.5 shrink-0">
                          {isHigh ? 'error' : 'warning'}
                        </span>
                        <div className="flex flex-col gap-0.5 min-w-0">
                          <span className="font-label text-label-md">{w.title}</span>
                          <span className="font-body text-body-sm opacity-90">{w.description}</span>
                        </div>
                      </div>
                      {w.category && (
                        <button
                          type="button"
                          onClick={() => openCategoryLimitModal(w.category!)}
                          className="px-2.5 py-1 rounded bg-light-surface/80 text-light-primary font-label text-label-sm hover:bg-light-surface shrink-0 whitespace-nowrap"
                        >
                          Edit Limit
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : metrics.allocatedTotal > 0 ? (
            <div className="p-3.5 rounded-md bg-success-container text-on-success-container border border-emerald-green/25 flex items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-gutter-xs">
                <span className="material-symbols-outlined text-[20px] shrink-0">verified</span>
                <span className="font-label text-label-md">
                  All {selectedMonthLabel} budgets are healthy — every category is below the 75% warning threshold.
                </span>
              </div>
              <span className="font-label text-label-sm tabular-nums whitespace-nowrap">
                {metrics.utilizationPct}% used
              </span>
            </div>
          ) : null}

          {/* 4 Monthly Budget Summary KPI Cards + Progress Bar */}
          <section className="bg-light-surface rounded-md border border-light-outline-variant p-5 sm:p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
              <div>
                <h2 className="font-headline text-headline-sm text-light-on-surface">
                  {selectedMonthLabel} Budget Overview
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Calculated live from {metrics.transactionCount}{' '}
                  {metrics.transactionCount === 1 ? 'expense' : 'expenses'} recorded in {selectedMonthLabel}
                </p>
              </div>
              <span
                className={`px-3 py-1 rounded-full font-label text-label-md whitespace-nowrap ${overallVisuals.badgeClass}`}
              >
                {overallVisuals.label} • {metrics.utilizationPct}% Used
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
              <article className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Total Monthly Budget
                </span>
                <span className="font-headline text-headline-md text-light-on-surface tabular-nums">
                  {formatINR(metrics.totalBudget)}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  {formatINR(metrics.allocatedTotal)} allocated across categories
                </span>
              </article>

              <article className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Total Amount Spent
                </span>
                <span className="font-headline text-headline-md text-light-primary tabular-nums">
                  {formatINR(metrics.totalSpent)}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  Across {metrics.transactionCount} {metrics.transactionCount === 1 ? 'transaction' : 'transactions'}
                </span>
              </article>

              <article className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Remaining Budget
                </span>
                <span
                  className={`font-headline text-headline-md tabular-nums ${
                    metrics.remainingBudget < 0 ? 'text-light-error' : 'text-light-secondary'
                  }`}
                >
                  {formatINR(metrics.remainingBudget)}
                </span>
                <span
                  className={`font-body text-body-sm ${
                    metrics.remainingBudget < 0 ? 'text-light-error' : 'text-on-success-container'
                  }`}
                >
                  {metrics.remainingBudget < 0
                    ? `Overspent by ${formatINR(Math.abs(metrics.remainingBudget))}`
                    : 'Available spending capacity'}
                </span>
              </article>

              <article className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-1">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Budget Utilisation
                </span>
                <span className={`font-headline text-headline-md tabular-nums ${overallVisuals.textClass}`}>
                  {metrics.utilizationPct}%
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  {metrics.unallocatedBudget > 0
                    ? `${formatINR(metrics.unallocatedBudget)} unallocated buffer`
                    : '100% allocated to categories'}
                </span>
              </article>
            </div>

            {/* Monthly Utilization Progress Bar */}
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between font-label text-label-sm tabular-nums">
                <span className="text-light-on-surface-variant">Monthly Progress</span>
                <span className="text-light-on-surface">
                  {formatINR(metrics.totalSpent)} / {formatINR(metrics.totalBudget)} ({metrics.utilizationExactPct.toFixed(1)}%)
                </span>
              </div>
              <div className="w-full h-3 rounded-full bg-light-surface-container-high overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-state-change ${overallVisuals.barClass}`}
                  style={{ width: `${utilizationBarWidth}%` }}
                />
              </div>
            </div>
          </section>

          {/* Visual Analytics Row: Category Comparison Chart + Utilisation Donut */}
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
            {/* Category Budget vs. Actual Spending Chart */}
            <article className="lg:col-span-7 bg-light-surface rounded-md border border-light-outline-variant p-5 sm:p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
              <header className="flex flex-wrap items-center justify-between gap-gutter-xs">
                <div>
                  <h2 className="font-headline text-headline-sm text-light-on-surface">
                    Category Budget vs. Actual Spending
                  </h2>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    Live comparison of allocated limits and recorded {selectedMonthLabel} expenses
                  </p>
                </div>
                <div className="flex items-center gap-gutter-md font-label text-label-sm text-light-on-surface-variant">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-light-primary-container border border-light-primary/30" />
                    Budget Limit
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-light-primary" />
                    Spent
                  </span>
                </div>
              </header>

              <div className="w-full">
                {(() => {
                  const maxVal = Math.max(
                    ...metrics.categories.map((c) => Math.max(c.limit, c.spent)),
                    100,
                  );
                  return (
                    <svg
                      viewBox="0 0 560 272"
                      className="w-full h-auto overflow-visible"
                      role="img"
                      aria-label="Category budget limit versus actual spending bar chart"
                    >
                      {metrics.categories.map((cat, idx) => {
                        const y = 8 + idx * 38;
                        const trackX = 112;
                        const maxBarW = 310;
                        const limitW = cat.limit > 0 ? Math.max(4, (cat.limit / maxVal) * maxBarW) : 0;
                        const spentW = cat.spent > 0 ? Math.max(4, (cat.spent / maxVal) * maxBarW) : 0;
                        const vis = getStatusVisuals(cat.status);
                        const fillHex =
                          cat.status === 'healthy' ? '#142B4F' : vis.barHex;

                        return (
                          <g key={cat.category}>
                            <text
                              x="0"
                              y={y + 16}
                              fill="#0F172A"
                              fontFamily="Inter, sans-serif"
                              fontSize="12"
                              fontWeight="600"
                            >
                              {cat.category}
                            </text>

                            {/* Background scale track */}
                            <rect
                              x={trackX}
                              y={y + 4}
                              width={maxBarW}
                              height="18"
                              rx="5"
                              fill="#F1F5F9"
                            />

                            {/* Budget limit bar */}
                            {limitW > 0 && (
                              <rect
                                x={trackX}
                                y={y + 4}
                                width={limitW}
                                height="18"
                                rx="5"
                                fill="#DCE6F5"
                                stroke="#94B0DA"
                                strokeWidth="1"
                              />
                            )}

                            {/* Actual spent bar */}
                            {spentW > 0 && (
                              <rect
                                x={trackX}
                                y={y + 7}
                                width={Math.min(maxBarW, spentW)}
                                height="12"
                                rx="4"
                                fill={fillHex}
                              />
                            )}

                            {/* Exact INR values */}
                            <text
                              x={trackX + maxBarW + 10}
                              y={y + 16}
                              fill="#334155"
                              fontFamily="Inter, sans-serif"
                              fontSize="11"
                              fontWeight="600"
                            >
                              {formatINR(cat.spent)} / {formatINR(cat.limit)}
                            </text>
                            <title>
                              {cat.category}: Spent {formatINR(cat.spent)} of {formatINR(cat.limit)} ({cat.utilizationPct}%)
                            </title>
                          </g>
                        );
                      })}
                    </svg>
                  );
                })()}
              </div>
            </article>

            {/* Budget Utilisation & Remaining Capacity Donut */}
            <article className="lg:col-span-5 bg-light-surface rounded-md border border-light-outline-variant p-5 sm:p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
              <header>
                <h2 className="font-headline text-headline-sm text-light-on-surface">
                  Utilisation &amp; Capacity
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Remaining spending capacity for {selectedMonthLabel}
                </p>
              </header>

              <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-gutter-lg">
                <div className="relative w-36 h-36 shrink-0 flex items-center justify-center">
                  <svg
                    viewBox="0 0 140 140"
                    className="w-full h-full -rotate-90"
                    role="img"
                    aria-label="Monthly budget utilisation donut chart"
                  >
                    <circle cx="70" cy="70" r="52" fill="none" stroke="#E2E8F0" strokeWidth="18" />
                    <circle
                      cx="70"
                      cy="70"
                      r="52"
                      fill="none"
                      stroke={overallVisuals.barHex}
                      strokeWidth="18"
                      strokeLinecap="round"
                      strokeDasharray={`${donutStrokeLength.toFixed(2)} ${donutCircumference.toFixed(2)}`}
                    />
                  </svg>
                  <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                    <span className="font-headline text-headline-sm text-light-on-surface tabular-nums">
                      {metrics.utilizationPct}%
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant">Used</span>
                  </div>
                </div>

                <div className="flex-1 w-full flex flex-col gap-gutter-sm">
                  <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between">
                    <span className="font-label text-label-sm text-light-on-surface-variant">Spent</span>
                    <span className="font-label text-label-md text-light-primary tabular-nums">
                      {formatINR(metrics.totalSpent)}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between">
                    <span className="font-label text-label-sm text-light-on-surface-variant">
                      {metrics.remainingBudget < 0 ? 'Over Limit' : 'Remaining Capacity'}
                    </span>
                    <span
                      className={`font-label text-label-md tabular-nums ${
                        metrics.remainingBudget < 0 ? 'text-light-error' : 'text-light-secondary'
                      }`}
                    >
                      {formatINR(Math.abs(metrics.remainingBudget))}
                    </span>
                  </div>
                  <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant flex items-center justify-between">
                    <span className="font-label text-label-sm text-light-on-surface-variant">
                      Unallocated Buffer
                    </span>
                    <span className="font-label text-label-md text-light-on-surface tabular-nums">
                      {formatINR(metrics.unallocatedBudget)}
                    </span>
                  </div>
                </div>
              </div>

              <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between text-body-sm text-light-on-surface-variant">
                <span>
                  Categories active:{' '}
                  <strong className="text-light-on-surface">
                    {metrics.categories.filter((c) => c.limit > 0).length} / 7
                  </strong>
                </span>
                <span>
                  Warnings:{' '}
                  <strong className={metrics.warnings.length > 0 ? 'text-light-error' : 'text-light-secondary'}>
                    {metrics.warnings.length}
                  </strong>
                </span>
              </footer>
            </article>
          </section>

          {/* Category-Wise Budgets Grid (All 7 Categories with Independent Edit) */}
          <section className="flex flex-col gap-gutter-sm">
            <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
              <div>
                <h2 className="font-headline text-headline-sm text-light-on-surface">
                  Category-Wise Budgets (7 Categories)
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Edit any category limit independently or adjust your entire monthly plan.
                </p>
              </div>
              <span className="font-label text-label-md text-light-primary tabular-nums">
                Allocated: {formatINR(metrics.allocatedTotal)} / {formatINR(metrics.totalBudget)}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-gutter-md items-stretch">
              {metrics.categories.map((cat) => {
                const ui = CATEGORY_UI[cat.category];
                const vis = getStatusVisuals(cat.status);
                const barW = Math.min(100, Math.max(0, cat.utilizationPct));

                return (
                  <article
                    key={cat.category}
                    className={`h-full bg-light-surface rounded-md border ${vis.borderClass} p-5 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_4px_12px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md`}
                  >
                    <header className="flex items-start justify-between gap-gutter-sm">
                      <div className="flex items-center gap-gutter-sm min-w-0">
                        <span
                          className={`w-10 h-10 rounded-md flex items-center justify-center shrink-0 ${ui.iconWrapClass}`}
                        >
                          <span className="material-symbols-outlined text-[20px]">{ui.icon}</span>
                        </span>
                        <div className="min-w-0">
                          <h3 className="font-title text-title-md text-light-on-surface truncate">
                            {cat.category}
                          </h3>
                          <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                            Limit: {formatINR(cat.limit)}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-full font-label text-label-sm whitespace-nowrap tabular-nums ${vis.badgeClass}`}
                      >
                        {cat.limit > 0 ? `${cat.utilizationPct}%` : vis.label}
                      </span>
                    </header>

                    <div className="flex flex-col gap-gutter-xs">
                      <div className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-state-change ${vis.barClass}`}
                          style={{ width: `${barW}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between font-body text-body-sm tabular-nums">
                        <span className="text-light-on-surface font-medium">
                          {formatINR(cat.spent)} spent
                        </span>
                        <span className={`font-semibold ${vis.textClass}`}>
                          {cat.remaining < 0
                            ? `${formatINR(Math.abs(cat.remaining))} over`
                            : `${formatINR(cat.remaining)} left`}
                        </span>
                      </div>
                    </div>

                    <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-gutter-xs">
                      <span className={`font-body text-body-sm flex items-center gap-1 ${vis.textClass}`}>
                        <span className="material-symbols-outlined text-[16px]">{vis.icon}</span>
                        <span>
                          {vis.label}
                          {cat.transactionCount > 0 ? ` • ${cat.transactionCount} tx` : ''}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={() => openCategoryLimitModal(cat.category)}
                        className="font-label text-label-md text-light-primary hover:underline whitespace-nowrap"
                      >
                        Edit limit
                      </button>
                    </footer>
                  </article>
                );
              })}
            </div>
          </section>
        </>
      )}

      {/* Empty State when Selected Month has no Budget */}
      {!budgetsLoading && !activeBudget && (
        <section className="bg-light-surface rounded-md border border-dashed border-light-outline-variant p-8 sm:p-10 text-center flex flex-col items-center gap-gutter-md shadow-[0_1px_2px_rgba(20,43,79,0.04)]">
          <span className="w-14 h-14 rounded-full bg-light-primary-container text-light-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[28px]">pie_chart</span>
          </span>
          <div className="flex flex-col gap-1 max-w-lg">
            <h2 className="font-headline text-headline-sm text-light-on-surface">
              No budget configured for {selectedMonthLabel}
            </h2>
            <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
              {selectedMonthExpenses.length > 0
                ? `You already have ${selectedMonthExpenses.length} logged ${
                    selectedMonthExpenses.length === 1 ? 'expense' : 'expenses'
                  } totaling ${formatINR(selectedMonthRawSpent)} in ${selectedMonthLabel}. Create a monthly budget to track category utilisation and smart warnings.`
                : `Set your total monthly spending limit and allocate budgets across Food, Transport, Education, Shopping, Entertainment, Healthcare, and Others.`}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-gutter-sm">
            <button
              type="button"
              onClick={() => openCreateModal(null)}
              className="min-h-[44px] px-5 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors shadow-sm inline-flex items-center gap-1.5"
            >
              <span className="material-symbols-outlined text-[18px]">add</span>
              <span>Create {selectedMonthLabel} Budget</span>
            </button>
            {monthlyBudgets.length > 0 && (
              <button
                type="button"
                onClick={() => openCreateModal(monthlyBudgets[0])}
                className="min-h-[44px] px-4 py-2.5 rounded-md bg-light-surface text-light-primary border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low transition-colors inline-flex items-center gap-1.5"
              >
                <span className="material-symbols-outlined text-[18px]">content_copy</span>
                <span>
                  Copy from {formatShortMonthYearLabel(monthlyBudgets[0].year, monthlyBudgets[0].month)}
                </span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* Historical Monthly Budgets Table */}
      {!budgetsLoading && historicalSummaries.length > 0 && (
        <section className="flex flex-col gap-gutter-sm">
          <div>
            <h2 className="font-headline text-headline-sm text-light-on-surface">
              Historical Monthly Budgets
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Every month is preserved independently in Cloud Firestore — select any month to inspect its category breakdown.
            </p>
          </div>

          <div className="bg-light-surface rounded-md border border-light-outline-variant overflow-x-auto shadow-[0_1px_3px_rgba(20,43,79,0.06)]">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-light-outline-variant bg-light-surface-container-low">
                  <th scope="col" className="py-3 px-4 font-label text-label-md text-light-on-surface-variant">
                    Month
                  </th>
                  <th scope="col" className="py-3 px-4 font-label text-label-md text-light-on-surface-variant text-right">
                    Total Budget
                  </th>
                  <th scope="col" className="py-3 px-4 font-label text-label-md text-light-on-surface-variant text-right">
                    Actual Spent
                  </th>
                  <th scope="col" className="hidden sm:table-cell py-3 px-4 font-label text-label-md text-light-on-surface-variant text-right">
                    Remaining
                  </th>
                  <th scope="col" className="py-3 px-4 font-label text-label-md text-light-on-surface-variant text-center">
                    Utilisation
                  </th>
                  <th scope="col" className="py-3 px-4 font-label text-label-md text-light-on-surface-variant text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant">
                {historicalSummaries.map((item) => {
                  const vis = getStatusVisuals(item.overallStatus);
                  const isCurrentSelection = item.budgetId === selectedBudgetId;
                  return (
                    <tr
                      key={item.budgetId}
                      className={`transition-colors ${
                        isCurrentSelection
                          ? 'bg-light-primary-container/30'
                          : 'hover:bg-light-surface-container-low'
                      }`}
                    >
                      <td className="py-3.5 px-4 font-label text-label-md text-light-on-surface whitespace-nowrap">
                        {item.monthLabel}
                        {isCurrentSelection && (
                          <span className="ml-2 px-2 py-0.5 rounded-full bg-light-primary text-light-on-primary font-label text-label-sm">
                            Viewing
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 font-body text-body-md text-light-on-surface text-right tabular-nums whitespace-nowrap">
                        {formatINR(item.totalBudget)}
                      </td>
                      <td className="py-3.5 px-4 font-label text-label-md text-light-primary text-right tabular-nums whitespace-nowrap">
                        {formatINR(item.totalSpent)}
                      </td>
                      <td
                        className={`hidden sm:table-cell py-3.5 px-4 font-label text-label-md text-right tabular-nums whitespace-nowrap ${
                          item.remainingBudget < 0 ? 'text-light-error' : 'text-light-secondary'
                        }`}
                      >
                        {formatINR(item.remainingBudget)}
                      </td>
                      <td className="py-3.5 px-4 text-center whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full font-label text-label-sm tabular-nums ${vis.badgeClass}`}
                        >
                          {item.utilizationPct}% • {vis.label}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedYear(item.year);
                            setSelectedMonth(item.month);
                          }}
                          className="font-label text-label-md text-light-primary hover:underline"
                        >
                          {isCurrentSelection ? 'Selected' : 'View'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Create / Edit Full Monthly Budget Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !savingModal && setModalMode(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="monthly-budget-modal-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-2xl p-6 flex flex-col gap-gutter-md max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="monthly-budget-modal-heading"
                  className="font-headline text-headline-sm text-light-on-surface"
                >
                  {modalMode === 'edit'
                    ? `Edit ${formatMonthYearLabel(draftYear, draftMonth)} Budget`
                    : 'Create Monthly Budget'}
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  Set your total monthly spending limit and allocate amounts across all 7 categories.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                disabled={savingModal}
                aria-label="Close budget modal"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {modalError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-light-error-container text-light-on-error-container flex items-start gap-gutter-xs"
              >
                <span className="material-symbols-outlined text-[18px] mt-0.5 shrink-0">error</span>
                <span className="font-body text-body-sm">{modalError}</span>
              </div>
            )}

            <form onSubmit={handleSaveMonthlyBudget} noValidate className="flex flex-col gap-gutter-md">
              {/* Month, Year & Total Budget */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">Month</span>
                  <select
                    value={draftMonth}
                    disabled={modalMode === 'edit' || savingModal}
                    onChange={(e) => {
                      setDraftMonth(Number(e.target.value));
                      setModalError(null);
                    }}
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:outline-none disabled:bg-light-surface-container-low disabled:opacity-75"
                  >
                    {MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx + 1}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">Year</span>
                  <select
                    value={draftYear}
                    disabled={modalMode === 'edit' || savingModal}
                    onChange={(e) => {
                      setDraftYear(Number(e.target.value));
                      setModalError(null);
                    }}
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:outline-none disabled:bg-light-surface-container-low disabled:opacity-75"
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="flex flex-col gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface">
                    Total Monthly Limit (₹) <span className="text-light-error">*</span>
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={draftTotal}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      setDraftTotal(e.target.value);
                      setModalError(null);
                    }}
                    placeholder="4000"
                    disabled={savingModal}
                    required
                    className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                  />
                </label>
              </div>

              {/* Allocation Live Meter + Helpers */}
              <div className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-sm text-light-on-surface">
                    Category Allocation Summary
                  </span>
                  <div className="flex items-center gap-gutter-xs">
                    <button
                      type="button"
                      onClick={handleAutoDistribute}
                      disabled={savingModal}
                      className="px-2.5 py-1 rounded bg-light-surface border border-light-outline-variant text-light-primary font-label text-label-sm hover:bg-light-primary-container/40"
                    >
                      Auto-Split Total
                    </button>
                    {draftAllocationSummary.diff < 0 && (
                      <button
                        type="button"
                        onClick={handleMatchTotalToCategories}
                        disabled={savingModal}
                        className="px-2.5 py-1 rounded bg-light-primary text-light-on-primary font-label text-label-sm hover:bg-light-tertiary"
                      >
                        Set Total to {formatINR(draftAllocationSummary.allocated)}
                      </button>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between font-body text-body-sm tabular-nums gap-gutter-xs">
                  <span className="text-light-on-surface-variant">
                    Allocated:{' '}
                    <strong className="text-light-on-surface">
                      {formatINR(draftAllocationSummary.allocated)}
                    </strong>{' '}
                    of {formatINR(draftAllocationSummary.validTotal)}
                  </span>
                  <span
                    className={
                      draftAllocationSummary.diff < 0
                        ? 'text-light-error font-semibold'
                        : 'text-light-secondary font-semibold'
                    }
                  >
                    {draftAllocationSummary.diff < 0
                      ? `Over by ${formatINR(Math.abs(draftAllocationSummary.diff))}`
                      : `${formatINR(draftAllocationSummary.diff)} unallocated`}
                  </span>
                </div>
              </div>

              {/* 7 Category Limit Inputs */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
                {EXPENSE_CATEGORIES.map((cat) => {
                  const ui = CATEGORY_UI[cat];
                  return (
                    <label
                      key={cat}
                      className="p-3 rounded border border-light-outline-variant bg-light-surface flex items-center justify-between gap-gutter-sm"
                    >
                      <span className="flex items-center gap-gutter-xs min-w-0">
                        <span
                          className={`w-8 h-8 rounded flex items-center justify-center shrink-0 ${ui.iconWrapClass}`}
                        >
                          <span className="material-symbols-outlined text-[18px]">{ui.icon}</span>
                        </span>
                        <span className="font-label text-label-md text-light-on-surface truncate">
                          {cat}
                        </span>
                      </span>
                      <div className="relative w-32 shrink-0">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant font-body text-body-sm">
                          ₹
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0"
                          aria-label={`${cat} budget limit in rupees`}
                          value={draftCategories[cat]}
                          disabled={savingModal}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            setDraftCategories((prev) => ({ ...prev, [cat]: nextVal }));
                            setModalError(null);
                          }}
                          className="w-full pl-6 pr-2.5 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-body text-body-md text-right tabular-nums focus:border-light-primary focus:bg-light-surface focus:outline-none"
                        />
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-gutter-sm pt-3 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setModalMode(null)}
                  disabled={savingModal}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingModal}
                  className="px-5 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary disabled:opacity-60"
                >
                  {savingModal
                    ? 'Saving...'
                    : modalMode === 'edit'
                      ? 'Save Budget Changes'
                      : 'Create Monthly Budget'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Independent Single-Category Edit Modal */}
      {editingCategory && activeBudget && categoryEditPreview && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !savingCatLimit && setEditingCategory(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="edit-category-limit-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-md p-6 flex flex-col gap-gutter-md"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-gutter-xs">
                <span
                  className={`w-9 h-9 rounded-md flex items-center justify-center ${CATEGORY_UI[editingCategory].iconWrapClass}`}
                >
                  <span className="material-symbols-outlined text-[20px]">
                    {CATEGORY_UI[editingCategory].icon}
                  </span>
                </span>
                <div>
                  <h2
                    id="edit-category-limit-heading"
                    className="font-headline text-headline-sm text-light-on-surface"
                  >
                    Edit {editingCategory} Limit
                  </h2>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {selectedMonthLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingCategory(null)}
                disabled={savingCatLimit}
                aria-label="Close category edit dialog"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {catModalError && (
              <div
                role="alert"
                className="p-3 rounded-md bg-light-error-container text-light-on-error-container font-body text-body-sm"
              >
                {catModalError}
              </div>
            )}

            <form onSubmit={handleSaveCategoryLimit} noValidate className="flex flex-col gap-gutter-md">
              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">
                  {editingCategory} Monthly Limit (₹)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  value={catLimitInput}
                  onChange={(e) => {
                    setCatLimitInput(e.target.value);
                    setCatModalError(null);
                  }}
                  disabled={savingCatLimit}
                  required
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                />
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  Up to {formatINR(categoryEditPreview.maxWithoutRaising)} fits within your current{' '}
                  {formatINR(activeBudget.totalBudget)} monthly total.
                </span>
              </label>

              {categoryEditPreview.excess > 0 && (
                <label className="p-3 rounded bg-warning-container/60 border border-warning/40 flex items-start gap-gutter-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoRaiseTotal}
                    onChange={(e) => {
                      setAutoRaiseTotal(e.target.checked);
                      setCatModalError(null);
                    }}
                    className="mt-1 accent-light-primary"
                  />
                  <span className="font-body text-body-sm text-on-warning-container">
                    Automatically raise {selectedMonthLabel} total budget from{' '}
                    <strong>{formatINR(activeBudget.totalBudget)}</strong> to{' '}
                    <strong>{formatINR(categoryEditPreview.nextSum)}</strong> so this limit fits.
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setEditingCategory(null)}
                  disabled={savingCatLimit}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCatLimit}
                  className="px-5 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary disabled:opacity-60"
                >
                  {savingCatLimit ? 'Saving...' : 'Update Limit'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Monthly Budget Confirmation Modal */}
      {confirmDeleteBudget && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !deletingBudget && setConfirmDeleteBudget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-budget-heading"
            onClick={(e) => e.stopPropagation()}
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-sm p-6 flex flex-col gap-gutter-md"
          >
            <div className="flex items-start gap-gutter-sm">
              <span className="w-10 h-10 rounded-full bg-light-error-container text-light-on-error-container flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">delete_forever</span>
              </span>
              <div className="flex flex-col gap-1">
                <h2 id="delete-budget-heading" className="font-headline text-headline-sm text-light-on-surface">
                  Delete Monthly Budget?
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant text-pretty">
                  Delete your{' '}
                  <strong className="text-light-on-surface">
                    {formatMonthYearLabel(confirmDeleteBudget.year, confirmDeleteBudget.month)}
                  </strong>{' '}
                  budget ({formatINR(confirmDeleteBudget.totalBudget)})? Your recorded expenses will not be affected.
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
                onClick={() => setConfirmDeleteBudget(null)}
                disabled={deletingBudget}
                className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDeleteBudget}
                disabled={deletingBudget}
                className="px-4 py-2 rounded bg-light-error text-light-on-error font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                {deletingBudget ? 'Deleting...' : 'Delete Budget'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
