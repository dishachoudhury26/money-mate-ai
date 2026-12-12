import {
  CategoryBudgetMap,
  EXPENSE_CATEGORIES,
  Expense,
  ExpenseCategory,
  MonthlyBudget,
} from '../types';
import { formatINR } from './formatters';

export type BudgetHealthStatus =
  | 'exceeded'
  | 'critical-90'
  | 'warning-75'
  | 'healthy'
  | 'unbudgeted';

export type BudgetWarningSeverity = 'exceeded' | 'critical-90' | 'warning-75';

export interface CategoryBudgetMetric {
  category: ExpenseCategory;
  limit: number;
  spent: number;
  remaining: number;
  utilizationPct: number;
  utilizationExactPct: number;
  status: BudgetHealthStatus;
  transactionCount: number;
}

export interface BudgetWarning {
  id: string;
  scope: 'monthly' | 'category';
  category?: ExpenseCategory;
  severity: BudgetWarningSeverity;
  title: string;
  description: string;
  utilizationPct: number;
}

export interface MonthlyBudgetMetrics {
  budgetId: string;
  month: number;
  year: number;
  monthLabel: string;
  totalBudget: number;
  totalSpent: number;
  remainingBudget: number;
  utilizationPct: number;
  utilizationExactPct: number;
  allocatedTotal: number;
  unallocatedBudget: number;
  transactionCount: number;
  overallStatus: BudgetHealthStatus;
  categories: CategoryBudgetMetric[];
  warnings: BudgetWarning[];
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;

export const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function roundCurrency(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function formatBudgetId(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

export function formatMonthYearLabel(year: number, month: number): string {
  const idx = Math.max(0, Math.min(11, month - 1));
  return `${MONTH_NAMES[idx]} ${year}`;
}

export function formatShortMonthYearLabel(year: number, month: number): string {
  const idx = Math.max(0, Math.min(11, month - 1));
  return `${SHORT_MONTH_NAMES[idx]} ${year}`;
}

export function getCurrentMonthYear(): { month: number; year: number } {
  const now = new Date();
  return {
    month: now.getMonth() + 1,
    year: now.getFullYear(),
  };
}

export function createEmptyCategoryBudgets(): CategoryBudgetMap {
  return {
    Food: 0,
    Transport: 0,
    Education: 0,
    Shopping: 0,
    Entertainment: 0,
    Healthcare: 0,
    Others: 0,
  };
}

export function sumCategoryBudgets(categoryBudgets: CategoryBudgetMap): number {
  let sum = 0;
  for (const cat of EXPENSE_CATEGORIES) {
    sum += Number(categoryBudgets[cat]) || 0;
  }
  return roundCurrency(sum);
}

/**
 * Filter expenses strictly to a specific calendar month (YYYY-MM),
 * safely handling expenses crossing month and year boundaries.
 */
export function getExpensesForMonth(
  expenses: Expense[],
  year: number,
  month: number,
): Expense[] {
  const prefix = `${formatBudgetId(year, month)}-`;
  return expenses.filter((exp) => typeof exp.date === 'string' && exp.date.startsWith(prefix));
}

export function computeMonthlyBudgetMetrics(
  budget: MonthlyBudget,
  allExpenses: Expense[],
): MonthlyBudgetMetrics {
  const monthExpenses = getExpensesForMonth(allExpenses, budget.year, budget.month);

  const spentByCategory: Record<ExpenseCategory, number> = createEmptyCategoryBudgets();
  const countByCategory: Record<ExpenseCategory, number> = createEmptyCategoryBudgets();

  let rawTotalSpent = 0;
  for (const exp of monthExpenses) {
    const amt = Number(exp.amount) || 0;
    rawTotalSpent += amt;
    const cat: ExpenseCategory = EXPENSE_CATEGORIES.includes(exp.category) ? exp.category : 'Others';
    spentByCategory[cat] = roundCurrency(spentByCategory[cat] + amt);
    countByCategory[cat] += 1;
  }

  const totalSpent = roundCurrency(rawTotalSpent);
  const totalBudget = roundCurrency(budget.totalBudget);
  const remainingBudget = roundCurrency(totalBudget - totalSpent);
  const utilizationExactPct = totalBudget > 0 ? (totalSpent / totalBudget) * 100 : 0;
  const utilizationPct = Math.round(utilizationExactPct);

  const allocatedTotal = sumCategoryBudgets(budget.categoryBudgets);
  const unallocatedBudget = roundCurrency(Math.max(0, totalBudget - allocatedTotal));

  const overallStatus: BudgetHealthStatus =
    totalBudget <= 0
      ? 'unbudgeted'
      : totalSpent >= totalBudget
        ? 'exceeded'
        : utilizationExactPct >= 90
          ? 'critical-90'
          : utilizationExactPct >= 75
            ? 'warning-75'
            : 'healthy';

  const categories: CategoryBudgetMetric[] = EXPENSE_CATEGORIES.map((category) => {
    const limit = roundCurrency(budget.categoryBudgets[category] ?? 0);
    const spent = spentByCategory[category];
    const remaining = roundCurrency(limit - spent);
    const catExactPct = limit > 0 ? (spent / limit) * 100 : spent > 0 ? 100 : 0;
    const catPct = Math.round(catExactPct);

    let status: BudgetHealthStatus;
    if (limit <= 0) {
      status = spent > 0 ? 'exceeded' : 'unbudgeted';
    } else if (spent >= limit) {
      status = 'exceeded';
    } else if (catExactPct >= 90) {
      status = 'critical-90';
    } else if (catExactPct >= 75) {
      status = 'warning-75';
    } else {
      status = 'healthy';
    }

    return {
      category,
      limit,
      spent,
      remaining,
      utilizationPct: catPct,
      utilizationExactPct: catExactPct,
      status,
      transactionCount: countByCategory[category],
    };
  });

  // Deduplicated smart warnings: at most ONE warning per condition (highest threshold only: 75%, 90%, 100%+)
  const warningsMap = new Map<string, BudgetWarning>();

  if (totalBudget > 0) {
    const monthName = formatMonthYearLabel(budget.year, budget.month);
    if (totalSpent > totalBudget) {
      const over = roundCurrency(totalSpent - totalBudget);
      warningsMap.set('monthly-budget', {
        id: 'monthly-budget',
        scope: 'monthly',
        severity: 'exceeded',
        title: `Monthly budget exceeded by ${formatINR(over)}`,
        description: `Total ${monthName} spending (${formatINR(totalSpent)}) has crossed your ${formatINR(totalBudget)} monthly limit (${utilizationPct}%).`,
        utilizationPct,
      });
    } else if (totalSpent === totalBudget) {
      warningsMap.set('monthly-budget', {
        id: 'monthly-budget',
        scope: 'monthly',
        severity: 'exceeded',
        title: `Monthly budget limit reached (100%)`,
        description: `Total ${monthName} spending (${formatINR(totalSpent)}) has reached 100% of your ${formatINR(totalBudget)} monthly limit (₹0 remaining).`,
        utilizationPct: 100,
      });
    } else if (utilizationExactPct >= 90) {
      warningsMap.set('monthly-budget', {
        id: 'monthly-budget',
        scope: 'monthly',
        severity: 'critical-90',
        title: `Monthly budget reached ${utilizationPct}% of your limit`,
        description: `${formatINR(totalSpent)} spent of your ${formatINR(totalBudget)} ${monthName} budget — only ${formatINR(remainingBudget)} remaining.`,
        utilizationPct,
      });
    } else if (utilizationExactPct >= 75) {
      warningsMap.set('monthly-budget', {
        id: 'monthly-budget',
        scope: 'monthly',
        severity: 'warning-75',
        title: `Monthly budget crossed 75% (${utilizationPct}% used)`,
        description: `${formatINR(totalSpent)} spent of your ${formatINR(totalBudget)} ${monthName} budget (${formatINR(remainingBudget)} remaining).`,
        utilizationPct,
      });
    }
  }

  for (const catMetric of categories) {
    const key = `cat-${catMetric.category}`;
    if (catMetric.status === 'exceeded') {
      const over = roundCurrency(catMetric.spent - catMetric.limit);
      warningsMap.set(key, {
        id: key,
        scope: 'category',
        category: catMetric.category,
        severity: 'exceeded',
        title:
          catMetric.limit <= 0
            ? `${catMetric.category} spending (${formatINR(catMetric.spent)}) has no allocated limit`
            : over > 0
              ? `${catMetric.category} budget exceeded by ${formatINR(over)}`
              : `${catMetric.category} budget limit reached (100%)`,
        description:
          catMetric.limit <= 0
            ? `You logged ${formatINR(catMetric.spent)} in ${catMetric.category} with ₹0 allocated. Edit the category limit to keep your plan balanced.`
            : over > 0
              ? `Spent ${formatINR(catMetric.spent)} of your ${formatINR(catMetric.limit)} ${catMetric.category} limit (${catMetric.utilizationPct}%).`
              : `Spent ${formatINR(catMetric.spent)} of your ${formatINR(catMetric.limit)} ${catMetric.category} limit (₹0 remaining).`,
        utilizationPct: catMetric.utilizationPct,
      });
    } else if (catMetric.status === 'critical-90') {
      warningsMap.set(key, {
        id: key,
        scope: 'category',
        category: catMetric.category,
        severity: 'critical-90',
        title: `${catMetric.category} reached ${catMetric.utilizationPct}% of its limit`,
        description: `${formatINR(catMetric.spent)} spent of ${formatINR(catMetric.limit)} — only ${formatINR(catMetric.remaining)} remaining before exceeding budget.`,
        utilizationPct: catMetric.utilizationPct,
      });
    } else if (catMetric.status === 'warning-75') {
      warningsMap.set(key, {
        id: key,
        scope: 'category',
        category: catMetric.category,
        severity: 'warning-75',
        title: `${catMetric.category} crossed 75% (${catMetric.utilizationPct}% used)`,
        description: `${formatINR(catMetric.spent)} spent of ${formatINR(catMetric.limit)} allocated (${formatINR(catMetric.remaining)} remaining).`,
        utilizationPct: catMetric.utilizationPct,
      });
    }
  }

  const severityOrder: Record<BudgetWarningSeverity, number> = {
    exceeded: 0,
    'critical-90': 1,
    'warning-75': 2,
  };

  const warnings = Array.from(warningsMap.values()).sort((a, b) => {
    const sevDiff = severityOrder[a.severity] - severityOrder[b.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.scope === 'monthly' && b.scope !== 'monthly') return -1;
    if (b.scope === 'monthly' && a.scope !== 'monthly') return 1;
    return b.utilizationPct - a.utilizationPct;
  });

  return {
    budgetId: budget.id,
    month: budget.month,
    year: budget.year,
    monthLabel: formatMonthYearLabel(budget.year, budget.month),
    totalBudget,
    totalSpent,
    remainingBudget,
    utilizationPct,
    utilizationExactPct,
    allocatedTotal,
    unallocatedBudget,
    transactionCount: monthExpenses.length,
    overallStatus,
    categories,
    warnings,
  };
}
