import React, { useEffect, useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { postAiEndpoint } from '../utils/aiApi';
import { EXPENSE_CATEGORIES, PageId } from '../types';
import { roundCurrency } from '../utils/budgetAnalytics';
import {
  computeWeeklySuggestion,
  formatDateCompact,
  formatINR,
} from '../utils/formatters';

interface DashboardScreenProps {
  onNavigate: (page: PageId, opts?: { focusAddExpense?: boolean }) => void;
  onOpenSettings?: () => void;
}

const CATEGORY_META: Record<
  string,
  { color: string; barClass: string; dotClass: string; icon: string; badgeClass: string; iconWrapClass: string }
> = {
  Food: {
    color: '#142B4F',
    barClass: 'bg-light-primary',
    dotClass: 'bg-light-primary',
    icon: 'restaurant',
    badgeClass: 'bg-light-primary-container text-light-on-primary-container',
    iconWrapClass: 'bg-light-primary-container text-light-primary',
  },
  Shopping: {
    color: '#D97706',
    barClass: 'bg-warning',
    dotClass: 'bg-warning',
    icon: 'shopping_bag',
    badgeClass: 'bg-warning-container text-on-warning-container',
    iconWrapClass: 'bg-warning-container text-on-warning-container',
  },
  Transport: {
    color: '#16A36A',
    barClass: 'bg-emerald-green',
    dotClass: 'bg-emerald-green',
    icon: 'directions_subway',
    badgeClass: 'bg-success-container text-on-success-container',
    iconWrapClass: 'bg-success-container text-on-success-container',
  },
  Education: {
    color: '#234375',
    barClass: 'bg-light-tertiary',
    dotClass: 'bg-light-tertiary',
    icon: 'menu_book',
    badgeClass: 'bg-light-tertiary-container text-light-on-tertiary-container',
    iconWrapClass: 'bg-light-tertiary-container text-light-on-tertiary-container',
  },
  Entertainment: {
    color: '#64748B',
    barClass: 'bg-light-outline',
    dotClass: 'bg-light-outline',
    icon: 'movie',
    badgeClass: 'bg-light-surface-container-high text-light-on-surface',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
  },
  Healthcare: {
    color: '#0D9488',
    barClass: 'bg-light-secondary',
    dotClass: 'bg-light-secondary',
    icon: 'medical_services',
    badgeClass: 'bg-success-container text-light-secondary',
    iconWrapClass: 'bg-success-container text-light-secondary',
  },
  Others: {
    color: '#94A3B8',
    barClass: 'bg-light-outline',
    dotClass: 'bg-light-outline',
    icon: 'category',
    badgeClass: 'bg-light-surface-container-high text-light-on-surface',
    iconWrapClass: 'bg-light-surface-container text-light-primary',
  },
};

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const DashboardScreen: React.FC<DashboardScreenProps> = ({
  onNavigate,
  onOpenSettings,
}) => {
  const {
    profile,
    expenses,
    currentMonthExpenses,
    currentMonthBudget,
    goals,
    alerts,
    totalExpenses,
    remainingBalance,
    totalBudgetLimit,
    totalGoalsSaved,
    categoryTotals,
    daysLeftInMonth,
    currentMonthLabel,
    snapshot,
  } = useFinance();

  const [chartRange, setChartRange] = useState<'6M' | '3M'>('6M');
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);
  const [customAiInsights, setCustomAiInsights] = useState<{
    spendingPattern: string;
    actionableTip: string;
  } | null>(null);
  const [refreshingInsights, setRefreshingInsights] = useState(false);
  const [insightsError, setInsightsError] = useState<string | null>(null);

  const safeProfile = profile!;
  const firstName = safeProfile.displayName.split(/\s+/)[0] || 'Student';

  // Invalidate cached Gemini insight text whenever real expenses or allowance change
  useEffect(() => {
    setCustomAiInsights(null);
  }, [totalExpenses, safeProfile.monthlyAllowance]);
  const allowance = Math.max(1, safeProfile.monthlyAllowance);
  const spentPct =
    safeProfile.monthlyAllowance > 0
      ? Math.min(100, Math.round((totalExpenses / allowance) * 100))
      : 0;
  const remainingPct =
    safeProfile.monthlyAllowance > 0
      ? Math.max(0, Math.min(100, Math.round((remainingBalance / allowance) * 100)))
      : 0;
  const dailySafe = Math.max(0, Math.round(remainingBalance / Math.max(1, daysLeftInMonth)));

  const primaryGoal = goals[0];
  const secondaryGoal = goals[1];
  const monthlySavingsTarget = Math.max(1000, Math.round(safeProfile.monthlyAllowance * 0.2));
  const savingsBarPct = Math.min(
    100,
    Math.round((safeProfile.monthlySavings / Math.max(1, monthlySavingsTarget)) * 100),
  );

  // Build real monthly bar series strictly from the authenticated user's logged expenses
  const chartData = useMemo(() => {
    const now = new Date();
    const count = chartRange === '3M' ? 3 : 6;
    const months: Array<{ key: string; month: string; spent: number; saved: number; isCurrent: boolean }> = [];

    for (let i = count - 1; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      months.push({
        key,
        month: SHORT_MONTHS[d.getMonth()],
        spent: 0,
        saved: i === 0 ? safeProfile.monthlySavings : 0,
        isCurrent: i === 0,
      });
    }

    const byKey = new Map(months.map((m) => [m.key, m]));
    for (const exp of expenses) {
      const ym = exp.date.slice(0, 7);
      const bucket = byKey.get(ym);
      if (bucket) {
        bucket.spent = roundCurrency(bucket.spent + exp.amount);
      }
    }

    return months;
  }, [chartRange, expenses, safeProfile.monthlySavings]);

  const chartSummary = useMemo(() => {
    const activeMonths = chartData.filter((m) => m.spent > 0 || m.saved > 0);
    const avg =
      activeMonths.length > 0
        ? Math.round(activeMonths.reduce((s, m) => s + m.spent, 0) / activeMonths.length)
        : 0;
    const highest = chartData.reduce((best, m) => (m.spent > best.spent ? m : best), chartData[0]);
    const bestSaved = chartData.reduce((best, m) => (m.saved > best.saved ? m : best), chartData[0]);
    return { avg, highest, bestSaved };
  }, [chartData]);

  // Donut chart segments (current month real spending)
  const breakdownItems = useMemo(() => {
    const orderedKeys = [
      'Food',
      'Transport',
      'Education',
      'Shopping',
      'Entertainment',
      'Healthcare',
      'Others',
    ];
    return orderedKeys
      .map((cat) => {
        const amt = categoryTotals[cat] || 0;
        const pct = totalExpenses > 0 ? Math.round((amt / totalExpenses) * 100) : 0;
        return { category: cat, amount: amt, pct };
      })
      .filter((i) => i.amount > 0)
      .sort((a, b) => b.amount - a.amount);
  }, [categoryTotals, totalExpenses]);

  const circumference = 2 * Math.PI * 52;
  const donutSegments = useMemo(() => {
    let offset = 0;
    return breakdownItems.map((item) => {
      const length = totalExpenses > 0 ? (item.amount / totalExpenses) * circumference : 0;
      const seg = {
        ...item,
        dasharray: `${length.toFixed(2)} ${circumference.toFixed(2)}`,
        dashoffset: (-offset).toFixed(2),
        color: CATEGORY_META[item.category]?.color || '#64748B',
      };
      offset += length;
      return seg;
    });
  }, [breakdownItems, totalExpenses, circumference]);

  const topCategory = breakdownItems[0] || null;

  const overBudgetItem = useMemo(() => {
    if (!currentMonthBudget) return null;
    let worst: { name: string; over: number } | null = null;
    for (const cat of EXPENSE_CATEGORIES) {
      const limit = currentMonthBudget.categoryBudgets[cat] || 0;
      const spent = categoryTotals[cat] || 0;
      if (limit > 0 && spent > limit) {
        const over = roundCurrency(spent - limit);
        if (!worst || over > worst.over) {
          worst = { name: cat, over };
        }
      }
    }
    return worst;
  }, [currentMonthBudget, categoryTotals]);

  const overallBudgetPct =
    totalBudgetLimit > 0 ? Math.min(100, Math.round((totalExpenses / totalBudgetLimit) * 100)) : 0;

  // Dynamic baseline insights derived strictly from user's real monthly data
  const baselineInsights = useMemo(() => {
    if (currentMonthExpenses.length === 0) {
      return {
        spendingPattern: `No expenses logged yet for ${currentMonthLabel} against your ${formatINR(safeProfile.monthlyAllowance)} monthly allowance.`,
        actionableTip: `Log your daily purchases and create category budgets to unlock personalized AI rupee-saving tips.`,
      };
    }
    const topLabel = topCategory
      ? `${topCategory.category} is your top spending category this month at ${formatINR(topCategory.amount)} (${topCategory.pct}% of spending).`
      : `You have logged ${formatINR(totalExpenses)} across ${currentMonthExpenses.length} transactions this month.`;
    const tipLabel = overBudgetItem
      ? `${overBudgetItem.name} is ${formatINR(overBudgetItem.over)} over budget. Trim discretionary spends to protect your ${formatINR(Math.max(0, remainingBalance))} remaining balance.`
      : `You have ${formatINR(remainingBalance)} left (${formatINR(dailySafe)}/day safe spend for ${daysLeftInMonth} days). Tap Gemini AI for a tailored savings tip.`;
    return { spendingPattern: topLabel, actionableTip: tipLabel };
  }, [
    currentMonthExpenses.length,
    currentMonthLabel,
    safeProfile.monthlyAllowance,
    topCategory,
    totalExpenses,
    overBudgetItem,
    remainingBalance,
    dailySafe,
    daysLeftInMonth,
  ]);

  const displayedInsights = customAiInsights || baselineInsights;

  const refreshAiInsights = async () => {
    setRefreshingInsights(true);
    setInsightsError(null);
    try {
      const data = await postAiEndpoint<{ spendingPattern?: string; actionableTip?: string }>(
        '/api/ai/insights',
        { context: snapshot },
        'Could not refresh AI insights.',
      );
      if (data.spendingPattern || data.actionableTip) {
        setCustomAiInsights({
          spendingPattern: data.spendingPattern || displayedInsights.spendingPattern,
          actionableTip: data.actionableTip || displayedInsights.actionableTip,
        });
      }
    } catch (err) {
      setInsightsError(err instanceof Error ? err.message : 'Unable to refresh insights.');
    } finally {
      setRefreshingInsights(false);
    }
  };

  // SVG bar chart geometry
  const maxChartVal = Math.max(
    safeProfile.monthlyAllowance,
    ...chartData.map((d) => d.spent + d.saved),
    1000,
  );
  const yBase = 200;
  const yTop = 24;
  const plotHeight = yBase - yTop;
  const allowanceY = yBase - (safeProfile.monthlyAllowance / maxChartVal) * plotHeight;

  const activeAlertsPreview = useMemo(() => {
    const high = alerts.find((a) => a.severity === 'high');
    const med = alerts.find((a) => a.severity === 'medium');
    const pos = alerts.find((a) => a.severity === 'positive');
    return [high, med, pos].filter((x): x is NonNullable<typeof x> => Boolean(x)).slice(0, 3);
  }, [alerts]);

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-7xl w-full mx-auto flex flex-col gap-gutter-xl">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface tracking-tight">
            Financial Overview
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Welcome back, {firstName}. Here is your {currentMonthLabel} allowance snapshot.
          </p>
        </div>
        <div className="flex items-center gap-gutter-sm w-full sm:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('assistant')}
            className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-gutter-xs px-4 py-2.5 rounded bg-light-surface text-light-primary border border-light-outline-variant font-label text-label-lg hover:bg-light-surface-container-low transition-colors duration-state-change whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px] text-emerald-green" aria-hidden="true">
              auto_awesome
            </span>
            <span>Ask AI</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigate('expenses', { focusAddExpense: true })}
            className="min-h-[44px] flex-1 sm:flex-none inline-flex items-center justify-center gap-gutter-xs px-4 py-2.5 rounded-md bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change shadow-sm whitespace-nowrap"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              add
            </span>
            <span>Add Expense</span>
          </button>
        </div>
      </div>

      {/* 4 Financial Summary KPI Cards */}
      <section aria-label="Financial Summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-gutter-md items-stretch">
        {/* Monthly Allowance */}
        <article className="h-full bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Monthly Allowance</span>
            <span className="w-9 h-9 rounded-md bg-light-primary-container text-light-primary flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">account_balance_wallet</span>
            </span>
          </header>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-headline text-headline-lg text-light-on-surface tracking-tight tabular-nums">
              {formatINR(safeProfile.monthlyAllowance)}
            </p>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container-high overflow-hidden">
              <div className="h-full bg-light-primary rounded-full w-full" />
            </div>
            <div className="flex items-center justify-between gap-gutter-xs pt-0.5">
              <span className="px-2 py-0.5 rounded-full bg-light-surface-container-low text-light-on-surface-variant font-label text-label-sm whitespace-nowrap">
                {currentMonthLabel}
              </span>
              {onOpenSettings ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="font-label text-label-sm text-light-primary hover:underline whitespace-nowrap"
                >
                  Edit Allowance
                </button>
              ) : (
                <span className="font-body text-body-sm text-light-on-surface-variant whitespace-nowrap">
                  Configured
                </span>
              )}
            </div>
          </div>
        </article>

        {/* Total Expenses */}
        <article className="h-full bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Total Expenses</span>
            <span className="w-9 h-9 rounded-md bg-warning-container text-on-warning-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">trending_down</span>
            </span>
          </header>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-headline text-headline-lg text-light-on-surface tracking-tight tabular-nums">
              {formatINR(totalExpenses)}
            </p>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container-high overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-state-change ${
                  spentPct >= 90
                    ? 'bg-light-error'
                    : spentPct >= 75
                      ? 'bg-warning'
                      : 'bg-light-primary'
                }`}
                style={{ width: `${spentPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-gutter-xs pt-0.5">
              <span
                className={`px-2 py-0.5 rounded-full font-label text-label-sm tabular-nums whitespace-nowrap ${
                  spentPct >= 90
                    ? 'bg-light-error-container text-light-on-error-container'
                    : spentPct >= 75
                      ? 'bg-warning-container text-on-warning-container'
                      : 'bg-light-primary-container text-light-on-primary-container'
                }`}
              >
                {spentPct}% used
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                {currentMonthExpenses.length} {currentMonthExpenses.length === 1 ? 'item' : 'items'}
              </span>
            </div>
          </div>
        </article>

        {/* Remaining Balance */}
        <article className="h-full bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Remaining Balance</span>
            <span className="w-9 h-9 rounded-md bg-success-container text-on-success-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">account_balance</span>
            </span>
          </header>
          <div className="flex flex-col gap-gutter-xs">
            <p
              className={`font-headline text-headline-lg tracking-tight tabular-nums ${
                remainingBalance < 0 ? 'text-light-error' : 'text-light-secondary'
              }`}
            >
              {formatINR(remainingBalance)}
            </p>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container-high overflow-hidden">
              <div
                className="h-full bg-emerald-green rounded-full transition-all duration-state-change"
                style={{ width: `${remainingPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-gutter-xs pt-0.5">
              <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container font-label text-label-sm tabular-nums whitespace-nowrap">
                {formatINR(dailySafe)}/day safe
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                {daysLeftInMonth}d left
              </span>
            </div>
          </div>
        </article>

        {/* Total Savings */}
        <article className="h-full bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-sm">
          <header className="flex items-center justify-between">
            <span className="font-label text-label-md text-light-on-surface-variant">Total Savings</span>
            <span className="w-9 h-9 rounded-md bg-success-container text-on-success-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[20px]">savings</span>
            </span>
          </header>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-headline text-headline-lg text-light-on-surface tracking-tight tabular-nums">
              {formatINR(safeProfile.monthlySavings)}
            </p>
            <div className="w-full h-1.5 rounded-full bg-light-surface-container-high overflow-hidden">
              <div
                className="h-full bg-emerald-green rounded-full transition-all duration-state-change"
                style={{ width: `${savingsBarPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-gutter-xs pt-0.5">
              <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container font-label text-label-sm tabular-nums whitespace-nowrap">
                +{formatINR(safeProfile.monthlySavings)} month
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                {formatINR(totalGoalsSaved)} in goals
              </span>
            </div>
          </div>
        </article>
      </section>

      {/* Analytics Chart + Category Breakdown */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
        {/* Monthly Spending Analytics Chart */}
        <article className="lg:col-span-7 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
          <header className="flex flex-wrap items-center justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-sm text-light-on-surface">
                Monthly Spending Analytics
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Logged spending vs. {formatINR(safeProfile.monthlyAllowance)} allowance (Last {chartRange === '6M' ? '6 months' : '3 months'})
              </p>
            </div>
            <div className="flex items-center gap-gutter-md">
              <span className="inline-flex items-center gap-gutter-xs font-label text-label-md text-light-on-surface-variant">
                <span className="w-2.5 h-2.5 rounded-full bg-light-primary" /> Spent
              </span>
              <span className="inline-flex items-center gap-gutter-xs font-label text-label-md text-light-on-surface-variant">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-green" /> Saved
              </span>
              <div className="inline-flex items-center rounded-md bg-light-surface-container-low p-0.5 border border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setChartRange('6M')}
                  className={
                    chartRange === '6M'
                      ? 'px-2.5 py-1 rounded bg-light-surface text-light-primary font-label text-label-sm shadow-sm'
                      : 'px-2.5 py-1 text-light-on-surface-variant font-label text-label-sm hover:text-light-on-surface'
                  }
                >
                  6M
                </button>
                <button
                  type="button"
                  onClick={() => setChartRange('3M')}
                  className={
                    chartRange === '3M'
                      ? 'px-2.5 py-1 rounded bg-light-surface text-light-primary font-label text-label-sm shadow-sm'
                      : 'px-2.5 py-1 text-light-on-surface-variant font-label text-label-sm hover:text-light-on-surface'
                  }
                >
                  3M
                </button>
              </div>
            </div>
          </header>

          {/* Bespoke SVG Stacked Bar Chart */}
          <div className="w-full pt-2 relative">
            <svg
              viewBox="0 0 600 236"
              className="w-full h-auto overflow-visible"
              role="img"
              aria-label="Monthly spending and savings stacked bar chart"
            >
              <line
                x1="48"
                y1={allowanceY}
                x2="584"
                y2={allowanceY}
                stroke="#16A36A"
                strokeWidth="1.2"
                strokeDasharray="4 4"
                opacity="0.65"
              />
              <text
                x="40"
                y={allowanceY + 4}
                textAnchor="end"
                fill="#475569"
                fontFamily="Inter, sans-serif"
                fontSize="11"
                fontWeight="500"
              >
                ₹{(safeProfile.monthlyAllowance / 1000).toFixed(1).replace(/\.0$/, '')}k
              </text>
              <text
                x="584"
                y={Math.max(12, allowanceY - 8)}
                textAnchor="end"
                fill="#138456"
                fontFamily="Inter, sans-serif"
                fontSize="10"
                fontWeight="600"
              >
                Allowance {formatINR(safeProfile.monthlyAllowance)}
              </text>

              <line x1="48" y1="112" x2="584" y2="112" stroke="#DCE3EC" strokeWidth="1" strokeDasharray="3 3" />
              <text x="40" y="116" textAnchor="end" fill="#475569" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="500">
                ₹{(maxChartVal / 2000).toFixed(1).replace(/\.0$/, '')}k
              </text>

              <line x1="48" y1="200" x2="584" y2="200" stroke="#DCE3EC" strokeWidth="1.2" />
              <text x="40" y="204" textAnchor="end" fill="#475569" fontFamily="Inter, sans-serif" fontSize="11" fontWeight="500">
                ₹0
              </text>

              {chartData.map((item, idx) => {
                const count = chartData.length;
                const plotWidth = 528;
                const slotW = plotWidth / count;
                const centerX = 52 + slotW * idx + slotW / 2;
                const barW = count === 3 ? 54 : 40;
                const isHovered = hoveredMonth === item.key;

                const spentH = item.spent > 0 ? Math.max(4, (item.spent / maxChartVal) * plotHeight) : 0;
                const savedH = item.saved > 0 ? Math.max(4, (item.saved / maxChartVal) * plotHeight) : 0;
                const spentY = yBase - spentH;
                const savedY = savedH > 0 ? (spentH > 0 ? spentY - savedH - 2 : yBase - savedH) : spentY;
                const labelY = Math.max(14, (savedH > 0 ? savedY : spentY) - 8);

                return (
                  <g
                    key={item.key}
                    onMouseEnter={() => setHoveredMonth(item.key)}
                    onMouseLeave={() => setHoveredMonth(null)}
                    className="cursor-pointer"
                  >
                    {(item.isCurrent || isHovered) && (
                      <rect
                        x={centerX - barW / 2 - 16}
                        y="10"
                        width={barW + 32}
                        height="218"
                        rx="8"
                        fill={isHovered ? '#EEF2F6' : '#F5F7FA'}
                      />
                    )}
                    {item.spent > 0 && (
                      <text
                        x={centerX}
                        y={labelY}
                        textAnchor="middle"
                        fill={item.isCurrent ? '#142B4F' : '#475569'}
                        fontFamily="Inter, sans-serif"
                        fontSize="11"
                        fontWeight={item.isCurrent ? '700' : '600'}
                      >
                        {item.spent >= 1000 ? `₹${(item.spent / 1000).toFixed(1)}k` : `₹${item.spent}`}
                      </text>
                    )}
                    {savedH > 0 && (
                      <rect
                        x={centerX - barW / 2}
                        y={savedY}
                        width={barW}
                        height={savedH}
                        rx="5"
                        fill="#16A36A"
                      />
                    )}
                    {spentH > 0 && (
                      <rect
                        x={centerX - barW / 2}
                        y={spentY}
                        width={barW}
                        height={spentH}
                        rx="5"
                        fill="#142B4F"
                      />
                    )}
                    <text
                      x={centerX}
                      y="220"
                      textAnchor="middle"
                      fill={item.isCurrent ? '#142B4F' : '#475569'}
                      fontFamily="Inter, sans-serif"
                      fontSize="12"
                      fontWeight={item.isCurrent ? '700' : '500'}
                    >
                      {item.month}
                    </text>
                    <title>
                      {item.month}: Spent {formatINR(item.spent)}, Saved {formatINR(item.saved)}
                    </title>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Chart Insights Footer */}
          <footer className="pt-3 border-t border-light-outline-variant grid grid-cols-3 gap-gutter-sm text-left">
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-variant">
                Avg Active Spend
              </span>
              <span className="font-label text-label-md text-light-on-surface tabular-nums">
                {formatINR(chartSummary.avg)} / mo
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-variant">Highest Spend</span>
              <span className="font-label text-label-md text-light-on-surface tabular-nums">
                {chartSummary.highest?.spent > 0
                  ? `${chartSummary.highest.month} (${formatINR(chartSummary.highest.spent)})`
                  : 'None yet'}
              </span>
            </div>
            <div className="flex flex-col">
              <span className="font-body text-body-sm text-light-on-surface-variant">Best Savings</span>
              <span className="font-label text-label-md text-light-secondary tabular-nums">
                {chartSummary.bestSaved?.saved > 0
                  ? `${chartSummary.bestSaved.month} (${formatINR(chartSummary.bestSaved.saved)})`
                  : 'None yet'}
              </span>
            </div>
          </footer>
        </article>

        {/* Category-wise Expense Breakdown */}
        <article className="lg:col-span-5 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
          <header className="flex items-center justify-between">
            <div>
              <h2 className="font-headline text-headline-sm text-light-on-surface">
                Category Breakdown
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                {formatINR(totalExpenses)} spent across {breakdownItems.length} {breakdownItems.length === 1 ? 'category' : 'categories'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('budgets')}
              className="font-label text-label-md text-light-primary hover:underline shrink-0"
            >
              View budgets
            </button>
          </header>

          <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-gutter-md">
            {/* Bespoke SVG Donut Chart */}
            <div className="relative w-32 h-32 shrink-0 flex items-center justify-center">
              <svg
                viewBox="0 0 140 140"
                className="w-full h-full -rotate-90"
                role="img"
                aria-label="Category expense breakdown donut chart"
              >
                <circle cx="70" cy="70" r="52" fill="none" stroke="#E8EDF3" strokeWidth="18" />
                {donutSegments.map((seg) => (
                  <circle
                    key={seg.category}
                    cx="70"
                    cy="70"
                    r="52"
                    fill="none"
                    stroke={seg.color}
                    strokeWidth="18"
                    strokeDasharray={seg.dasharray}
                    strokeDashoffset={seg.dashoffset}
                  />
                ))}
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                <span className="font-headline text-title-md text-light-on-surface tabular-nums">
                  {formatINR(totalExpenses)}
                </span>
                <span className="font-body text-body-sm text-light-on-surface-variant">Spent</span>
              </div>
            </div>

            {/* Category Progress Bars */}
            <div className="flex-1 w-full flex flex-col gap-gutter-sm">
              {breakdownItems.length > 0 ? (
                breakdownItems.map((item) => {
                  const meta = CATEGORY_META[item.category] || CATEGORY_META.Others;
                  return (
                    <div key={item.category} className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-gutter-xs">
                        <span className="inline-flex items-center gap-1.5 font-label text-label-md text-light-on-surface whitespace-nowrap">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${meta.dotClass}`} />
                          {item.category}
                        </span>
                        <span className="font-label text-label-md text-light-on-surface tabular-nums whitespace-nowrap">
                          {formatINR(item.amount)} ({item.pct}%)
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-light-surface-container-high overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all duration-state-change ${meta.barClass}`}
                          style={{ width: `${item.pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant text-center flex flex-col gap-1">
                  <span className="font-label text-label-md text-light-on-surface">No expenses yet</span>
                  <span className="font-body text-body-sm text-light-on-surface-variant">
                    Add your first transaction to see your category breakdown.
                  </span>
                </div>
              )}
            </div>
          </div>

          <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-2">
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Top category:{' '}
              <strong className="font-semibold text-light-on-surface">
                {topCategory ? `${topCategory.category} (${topCategory.pct}%)` : 'None yet'}
              </strong>
            </span>
            {overBudgetItem ? (
              <span className="px-2 py-0.5 rounded-full bg-light-error-container text-light-on-error-container font-label text-label-sm whitespace-nowrap tabular-nums">
                {overBudgetItem.name} +{formatINR(overBudgetItem.over)} over
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-success-container text-on-success-container font-label text-label-sm whitespace-nowrap">
                All within cap
              </span>
            )}
          </footer>
        </article>
      </section>

      {/* AI Insights + Budget & Savings Progress + Spending Alerts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-stretch">
        {/* AI-Generated Financial Insights */}
        <article className="lg:col-span-4 bg-light-primary text-light-on-primary rounded-md p-6 shadow-[0_1px_2px_rgba(20,43,79,0.08),0_6px_16px_rgba(20,43,79,0.12)] flex flex-col justify-between gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-xs">
            <div className="flex items-center gap-gutter-xs min-w-0">
              <span className="w-7 h-7 rounded-md bg-emerald-green flex items-center justify-center text-light-on-primary shrink-0">
                <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
              </span>
              <h2 className="font-title text-label-lg text-light-on-primary truncate">
                AI Financial Insights
              </h2>
            </div>
            <button
              type="button"
              onClick={refreshAiInsights}
              disabled={refreshingInsights}
              title="Refresh live insights with Gemini AI"
              className="px-2.5 py-0.5 rounded-full bg-light-tertiary text-light-on-tertiary font-label text-label-sm shrink-0 whitespace-nowrap hover:bg-light-tertiary/80 transition-colors inline-flex items-center gap-1 disabled:opacity-60"
            >
              <span className={`material-symbols-outlined text-[13px] ${refreshingInsights ? 'animate-spin' : ''}`}>
                refresh
              </span>
              <span>{refreshingInsights ? 'Analyzing' : 'Gemini AI'}</span>
            </button>
          </header>

          <div className="flex flex-col gap-gutter-sm">
            {insightsError && (
              <p className="text-body-sm text-light-error-container bg-light-error/30 p-2.5 rounded">
                {insightsError}
              </p>
            )}
            <div className="p-3 rounded-md bg-light-tertiary/60 border border-light-inverse-primary/20 flex flex-col gap-1">
              <span className="font-label text-label-sm text-success-container uppercase tracking-wider">
                Spending Pattern
              </span>
              <p className="font-body text-body-sm text-light-on-primary text-pretty">
                {displayedInsights.spendingPattern}
              </p>
            </div>
            <div className="p-3 rounded-md bg-light-tertiary/60 border border-light-inverse-primary/20 flex flex-col gap-1">
              <span className="font-label text-label-sm text-success-container uppercase tracking-wider">
                Actionable Tip
              </span>
              <p className="font-body text-body-sm text-light-inverse-primary text-pretty">
                {displayedInsights.actionableTip}
              </p>
            </div>
          </div>

          <footer className="flex items-center justify-between pt-2 border-t border-light-tertiary">
            <button
              type="button"
              onClick={() => onNavigate('assistant')}
              className="inline-flex items-center gap-gutter-xs font-label text-label-md text-success-container hover:underline"
            >
              <span>Chat with AI</span>
              <span className="material-symbols-outlined text-[16px]">arrow_forward</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('advisor')}
              className="font-label text-label-sm text-light-inverse-primary hover:text-light-on-primary hover:underline"
            >
              Test a Purchase
            </button>
          </footer>
        </article>

        {/* Monthly Budget & Savings Goal Progress */}
        <article className="lg:col-span-4 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
          <header className="flex items-center justify-between gap-gutter-sm">
            <h2 className="font-headline text-headline-sm text-light-on-surface truncate">
              Budget &amp; Goals
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('budgets')}
              className="font-label text-label-md text-light-primary hover:underline shrink-0"
            >
              Manage
            </button>
          </header>

          <div className="flex flex-col gap-gutter-sm">
            <div className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface whitespace-nowrap">
                  Monthly Budget
                </span>
                <span className="font-label text-label-md text-light-primary tabular-nums whitespace-nowrap">
                  {overallBudgetPct}%
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden">
                <div
                  className="h-full bg-light-primary rounded-full transition-all duration-state-change"
                  style={{ width: `${overallBudgetPct}%` }}
                />
              </div>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                {totalBudgetLimit > 0
                  ? `${formatINR(totalExpenses)} of ${formatINR(totalBudgetLimit)} • ${formatINR(Math.max(0, totalBudgetLimit - totalExpenses))} left`
                  : 'No category budgets set yet'}
              </span>
            </div>

            {primaryGoal ? (
              <div className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface whitespace-nowrap truncate">
                    {primaryGoal.name}
                  </span>
                  <span className="font-label text-label-md text-light-secondary tabular-nums whitespace-nowrap">
                    {Math.min(100, Math.round((primaryGoal.savedAmount / Math.max(1, primaryGoal.targetAmount)) * 100))}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden">
                  <div
                    className="h-full bg-emerald-green rounded-full transition-all duration-state-change"
                    style={{
                      width: `${Math.min(100, Math.round((primaryGoal.savedAmount / Math.max(1, primaryGoal.targetAmount)) * 100))}%`,
                    }}
                  />
                </div>
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  {formatINR(primaryGoal.savedAmount)} of {formatINR(primaryGoal.targetAmount)} •{' '}
                  {formatINR(
                    computeWeeklySuggestion(
                      primaryGoal.savedAmount,
                      primaryGoal.targetAmount,
                      primaryGoal.targetDate,
                    ),
                  )}
                  /wk
                </span>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => onNavigate('goals')}
                className="p-4 rounded-md bg-light-surface-container-low border border-dashed border-light-outline-variant text-left hover:border-light-primary transition-colors flex items-center justify-between gap-gutter-sm"
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-label text-label-md text-light-on-surface">
                    Create a Savings Goal
                  </span>
                  <span className="font-body text-body-sm text-light-on-surface-variant">
                    Track targets like an emergency fund or laptop.
                  </span>
                </div>
                <span className="material-symbols-outlined text-[18px] text-light-primary">add</span>
              </button>
            )}

            {secondaryGoal && (
              <div className="p-3.5 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                <div className="flex items-center justify-between gap-gutter-xs">
                  <span className="font-label text-label-md text-light-on-surface whitespace-nowrap truncate">
                    {secondaryGoal.name}
                  </span>
                  <span className="font-label text-label-md text-light-secondary tabular-nums whitespace-nowrap">
                    {Math.min(100, Math.round((secondaryGoal.savedAmount / Math.max(1, secondaryGoal.targetAmount)) * 100))}%
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-light-surface-container-high overflow-hidden">
                  <div
                    className="h-full bg-emerald-green rounded-full transition-all duration-state-change"
                    style={{
                      width: `${Math.min(100, Math.round((secondaryGoal.savedAmount / Math.max(1, secondaryGoal.targetAmount)) * 100))}%`,
                    }}
                  />
                </div>
                <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                  {formatINR(secondaryGoal.savedAmount)} of {formatINR(secondaryGoal.targetAmount)} •{' '}
                  {formatINR(Math.max(0, secondaryGoal.targetAmount - secondaryGoal.savedAmount))} left
                </span>
              </div>
            )}
          </div>
        </article>

        {/* Spending Alerts Preview */}
        <article className="lg:col-span-4 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md">
          <header className="flex items-center justify-between">
            <h2 className="font-headline text-headline-sm text-light-on-surface">Spending Alerts</h2>
            <button
              type="button"
              onClick={() => onNavigate('alerts')}
              className="font-label text-label-md text-light-primary hover:underline shrink-0"
            >
              All ({alerts.length})
            </button>
          </header>

          <div className="flex flex-col gap-gutter-sm">
            {activeAlertsPreview.map((alert) => {
              const toneClass =
                alert.severity === 'high'
                  ? 'bg-light-error-container text-light-on-error-container'
                  : alert.severity === 'medium'
                    ? 'bg-warning-container text-on-warning-container'
                    : 'bg-success-container text-on-success-container';

              return (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => onNavigate('alerts')}
                  className={`w-full text-left p-3.5 rounded-md flex items-start gap-gutter-sm hover:opacity-95 transition-opacity ${toneClass}`}
                >
                  <span className="material-symbols-outlined text-[18px] mt-0.5 shrink-0">
                    {alert.icon}
                  </span>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="font-label text-label-md truncate">{alert.title}</span>
                    <span className="font-body text-body-sm line-clamp-2 opacity-90">
                      {alert.description}
                    </span>
                  </div>
                </button>
              );
            })}
            {activeAlertsPreview.length === 0 && (
              <div className="p-4 rounded-md bg-success-container text-on-success-container flex items-center gap-gutter-sm">
                <span className="material-symbols-outlined text-[18px]">check_circle</span>
                <span className="font-body text-body-sm">No spending warnings right now.</span>
              </div>
            )}
          </div>
        </article>
      </section>

      {/* Recent Transactions Table */}
      <section className="flex flex-col gap-gutter-sm">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-headline text-headline-sm text-light-on-surface">
              Recent Transactions
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Latest {Math.min(4, expenses.length)} of {expenses.length} logged transactions
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className="font-label text-label-md text-light-primary hover:underline shrink-0"
          >
            View all expenses
          </button>
        </div>

        <div className="bg-light-surface rounded-md border border-light-outline-variant overflow-x-auto shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)]">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant bg-light-surface-container-low">
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant">
                  Transaction
                </th>
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant">
                  Category
                </th>
                <th scope="col" className="hidden sm:table-cell py-3 px-4 font-label text-label-md text-light-on-surface-variant">
                  Date &amp; Method
                </th>
                <th scope="col" className="py-3 px-3 sm:px-4 font-label text-label-md text-light-on-surface-variant text-right">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant">
              {expenses.slice(0, 4).map((exp) => {
                const meta = CATEGORY_META[exp.category] || CATEGORY_META.Others;
                return (
                  <tr
                    key={exp.id}
                    className="hover:bg-light-surface-container-low transition-colors duration-state-change"
                  >
                    <td className="py-3.5 px-3 sm:px-4">
                      <div className="flex items-center gap-gutter-sm">
                        <span
                          className={`w-9 h-9 rounded-md flex items-center justify-center shrink-0 ${meta.iconWrapClass}`}
                        >
                          <span className="material-symbols-outlined text-[18px]">{meta.icon}</span>
                        </span>
                        <div className="flex flex-col min-w-0">
                          <span className="font-label text-label-md text-light-on-surface truncate">
                            {exp.title}
                          </span>
                          <span className="font-body text-body-sm text-light-on-surface-variant truncate">
                            {exp.description || exp.paymentMethod}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 sm:px-4">
                      <span className={`px-2.5 py-0.5 rounded-full font-label text-label-md whitespace-nowrap ${meta.badgeClass}`}>
                        {exp.category}
                      </span>
                    </td>
                    <td className="hidden sm:table-cell py-3.5 px-4 font-body text-body-sm text-light-on-surface-variant whitespace-nowrap tabular-nums">
                      {formatDateCompact(exp.date)} • {exp.paymentMethod}
                    </td>
                    <td className="py-3.5 px-3 sm:px-4 font-label text-label-lg text-light-on-surface text-right tabular-nums whitespace-nowrap">
                      -{formatINR(exp.amount)}
                    </td>
                  </tr>
                );
              })}
              {expenses.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-10 px-4 text-center">
                    <div className="flex flex-col items-center gap-gutter-sm">
                      <span className="font-body text-body-md text-light-on-surface-variant">
                        No transactions logged yet. Start tracking your expenses to build your live dashboard.
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('expenses', { focusAddExpense: true })}
                        className="px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary transition-colors"
                      >
                        Log Your First Expense
                      </button>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
};
