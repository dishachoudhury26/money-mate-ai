import React, { useEffect, useMemo, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { postAiEndpoint } from '../utils/aiApi';
import { EXPENSE_CATEGORIES, ExpenseCategory } from '../types';
import { roundCurrency } from '../utils/budgetAnalytics';
import { formatINR } from '../utils/formatters';

function parsePriceInput(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return NaN;
  return Number(cleaned);
}

interface VerdictResult {
  verdict: 'Affordable' | 'Consider Waiting' | 'Not Recommended';
  title: string;
  explanation: string;
  budgetImpact: string;
  savingsImpact: string;
  isAiGenerated: boolean;
}

function computeBaselineVerdict(
  name: string,
  price: number,
  remainingBalance: number,
  totalExpenses: number,
  totalBudgetLimit: number,
  daysLeftInMonth: number,
): VerdictResult {
  const safeBal = Math.max(1, remainingBalance);
  const after = remainingBalance - price;
  const pct = remainingBalance <= 0 ? 100 : Math.round((price / safeBal) * 100);
  const nextTotal = totalExpenses + price;
  const nextBudgetPct = totalBudgetLimit > 0 ? Math.round((nextTotal / totalBudgetLimit) * 100) : 0;

  if (remainingBalance > 0 && pct <= 25) {
    return {
      verdict: 'Affordable',
      title: `Affordable — ${name} fits your budget`,
      explanation: `Uses only ${pct}% of your remaining ${formatINR(remainingBalance)} balance. You still have ${formatINR(after)} left for essentials and savings.`,
      budgetImpact:
        totalBudgetLimit > 0
          ? `Keeps total spending at ${formatINR(nextTotal)} (${nextBudgetPct}% of ${formatINR(totalBudgetLimit)} budget).`
          : `Brings total logged expenses to ${formatINR(nextTotal)}.`,
      savingsImpact: 'No delay expected to your active savings goals.',
      isAiGenerated: false,
    };
  }
  if (remainingBalance > 0 && pct <= 75) {
    const dailyLeft = Math.max(0, Math.round(after / Math.max(1, daysLeftInMonth)));
    return {
      verdict: 'Consider Waiting',
      title: `Consider Waiting before buying ${name}`,
      explanation: `This purchase uses ${pct}% of your remaining ${formatINR(remainingBalance)} balance, leaving ${formatINR(dailyLeft)}/day for the next ${daysLeftInMonth} days. Consider saving up over a few weeks first.`,
      budgetImpact:
        totalBudgetLimit > 0
          ? `Pushes total monthly expenses from ${formatINR(totalExpenses)} to ${formatINR(nextTotal)} (${nextBudgetPct}% of ${formatINR(totalBudgetLimit)} budget).`
          : `Pushes total logged expenses from ${formatINR(totalExpenses)} to ${formatINR(nextTotal)}.`,
      savingsImpact: 'May slow down your monthly savings contributions.',
      isAiGenerated: false,
    };
  }
  return {
    verdict: 'Not Recommended',
    title: `Not Recommended — ${name} strains your allowance`,
    explanation: `This uses ${pct}% of your remaining ${formatINR(remainingBalance)} balance${after < 0 ? ' and puts you in deficit' : ''}. Create a dedicated Savings Goal instead.`,
    budgetImpact:
      totalBudgetLimit > 0
        ? nextTotal > totalBudgetLimit
          ? `Exceeds your ${formatINR(totalBudgetLimit)} monthly budget by ${formatINR(roundCurrency(nextTotal - totalBudgetLimit))}.`
          : `Pushes monthly spending to ${formatINR(roundCurrency(nextTotal))} (${nextBudgetPct}% of your ${formatINR(totalBudgetLimit)} budget) while using ${pct}% of your remaining allowance.`
        : `Pushes total expenses to ${formatINR(roundCurrency(nextTotal))}, straining your available balance.`,
    savingsImpact: 'Would require dipping into savings or next month’s allowance.',
    isAiGenerated: false,
  };
}

export const PurchaseAdvisorScreen: React.FC = () => {
  const { remainingBalance, totalExpenses, totalBudgetLimit, daysLeftInMonth, snapshot } = useFinance();

  const [productName, setProductName] = useState('Wireless Earbuds');
  const [priceStr, setPriceStr] = useState('1200');
  const [category, setCategory] = useState<ExpenseCategory>('Shopping');

  const [activeProduct, setActiveProduct] = useState('Wireless Earbuds');
  const [activePrice, setActivePrice] = useState(1200);
  const [aiVerdict, setAiVerdict] = useState<VerdictResult | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Invalidate cached AI recommendation if live balances change
  useEffect(() => {
    setAiVerdict(null);
  }, [remainingBalance, totalExpenses]);

  const baseline = useMemo(
    () =>
      computeBaselineVerdict(
        activeProduct,
        activePrice,
        remainingBalance,
        totalExpenses,
        totalBudgetLimit,
        daysLeftInMonth,
      ),
    [activeProduct, activePrice, remainingBalance, totalExpenses, totalBudgetLimit, daysLeftInMonth],
  );

  const verdict = aiVerdict || baseline;

  const afterPurchase = remainingBalance - activePrice;
  const pctUsed =
    remainingBalance > 0 ? Math.round((activePrice / remainingBalance) * 100) : 100;
  const barUsedPct = Math.max(0, Math.min(100, pctUsed));
  const bufferLeftPct = Math.max(0, 100 - barUsedPct);

  const runAnalysis = async (name: string, price: number, cat: ExpenseCategory) => {
    const cleanName = name.trim() || 'this item';
    const cleanPrice = Math.max(1, Number(price) || 0);
    setActiveProduct(cleanName);
    setActivePrice(cleanPrice);
    setAiVerdict(null);
    setAiError(null);
    setAnalyzing(true);

    try {
      const data = await postAiEndpoint<{
        verdict?: string;
        title?: string;
        explanation?: string;
        budgetImpact?: string;
        savingsImpact?: string;
      }>(
        '/api/ai/purchase-advice',
        {
          productName: cleanName,
          price: cleanPrice,
          category: cat,
          context: snapshot,
        },
        'Unable to fetch Gemini AI purchase advice.',
      );

      const rawVerdict = String(data.verdict || '');
      const normalizedVerdict: VerdictResult['verdict'] =
        rawVerdict === 'Affordable' || rawVerdict === 'Not Recommended'
          ? rawVerdict
          : rawVerdict === 'Consider Waiting'
            ? 'Consider Waiting'
            : baseline.verdict;

      setAiVerdict({
        verdict: normalizedVerdict,
        title: String(data.title || baseline.title),
        explanation: String(data.explanation || baseline.explanation),
        budgetImpact: String(data.budgetImpact || baseline.budgetImpact),
        savingsImpact: String(data.savingsImpact || baseline.savingsImpact),
        isAiGenerated: true,
      });
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : 'Could not reach Gemini AI; showing calculated budget impact.',
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!productName.trim()) {
      setFormError('Please enter a product name.');
      return;
    }
    const parsedPrice = parsePriceInput(priceStr);
    if (!Number.isFinite(parsedPrice) || parsedPrice <= 0 || parsedPrice > 10000000) {
      setFormError('Please enter a valid price between ₹1 and ₹1,00,00,000.');
      return;
    }
    void runAnalysis(productName, roundCurrency(parsedPrice), category);
  };

  const loadScenario = (name: string, price: number, cat: ExpenseCategory) => {
    setProductName(name);
    setPriceStr(String(price));
    setCategory(cat);
    void runAnalysis(name, price, cat);
  };

  const verdictBorderClass =
    verdict.verdict === 'Affordable'
      ? 'border-emerald-green'
      : verdict.verdict === 'Consider Waiting'
        ? 'border-warning'
        : 'border-light-error';

  const verdictBadgeClass =
    verdict.verdict === 'Affordable'
      ? 'bg-success-container text-on-success-container'
      : verdict.verdict === 'Consider Waiting'
        ? 'bg-warning-container text-on-warning-container'
        : 'bg-light-error-container text-light-on-error-container';

  const impactBarColor =
    verdict.verdict === 'Affordable'
      ? 'bg-emerald-green'
      : verdict.verdict === 'Consider Waiting'
        ? 'bg-warning'
        : 'bg-light-error';

  const afterColorClass =
    afterPurchase < 0
      ? 'text-light-error'
      : pctUsed <= 25
        ? 'text-light-secondary'
        : 'text-on-warning-container';

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-7xl w-full mx-auto flex flex-col gap-gutter-lg">
      <div>
        <h1 className="font-headline text-headline-md sm:text-headline-lg text-light-on-surface">
          Smart Purchase Advisor
        </h1>
        <p className="font-body text-body-md text-light-on-surface-variant">
          Test any purchase before you buy to see its real impact on your remaining balance and savings goals.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Left: Purchase Input Form */}
        <section className="lg:col-span-5 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-md">
          <h2 className="font-headline text-headline-sm text-light-on-surface">
            Evaluate a Purchase
          </h2>

          {formError && (
            <div
              role="alert"
              className="p-3 rounded bg-light-error-container text-light-on-error-container font-body text-body-sm flex items-start gap-2"
            >
              <span className="material-symbols-outlined text-[18px] text-light-error shrink-0">
                error
              </span>
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-gutter-md">
            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface">Product name</span>
              <input
                type="text"
                value={productName}
                onChange={(e) => {
                  setProductName(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="e.g., Wireless Earbuds"
                maxLength={100}
                required
                className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface">
                Product price (₹)
              </span>
              <input
                type="text"
                inputMode="decimal"
                value={priceStr}
                onChange={(e) => {
                  setPriceStr(e.target.value);
                  if (formError) setFormError(null);
                }}
                placeholder="1200"
                required
                className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface">
                Purchase category
              </span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseCategory)}
                className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>

            <button
              type="submit"
              disabled={analyzing}
              className="min-h-[44px] w-full inline-flex items-center justify-center gap-gutter-xs px-5 py-3 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change shadow-sm disabled:opacity-60"
            >
              <span className={`material-symbols-outlined text-[18px] ${analyzing ? 'animate-spin' : ''}`}>
                {analyzing ? 'progress_activity' : 'auto_awesome'}
              </span>
              <span>{analyzing ? 'Evaluating with Gemini AI...' : 'Check Affordability'}</span>
            </button>
          </form>

          {/* Quick Test Scenarios */}
          <div className="pt-3 border-t border-light-outline-variant flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface-variant">
              Quick test scenarios:
            </span>
            <div className="flex flex-wrap gap-gutter-xs">
              <button
                type="button"
                disabled={analyzing}
                onClick={() => loadScenario('Python Textbook', 350, 'Education')}
                className="px-3 py-1.5 rounded-full bg-success-container text-on-success-container font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                ₹350 Book
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => loadScenario('Wireless Earbuds', 1200, 'Shopping')}
                className="px-3 py-1.5 rounded-full bg-warning-container text-on-warning-container font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                ₹1,200 Earbuds
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => loadScenario('Gaming Mouse', 2400, 'Shopping')}
                className="px-3 py-1.5 rounded-full bg-light-error-container text-light-on-error-container font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                ₹2,400 Mouse
              </button>
            </div>
          </div>
        </section>

        {/* Right: Live Financial Impact & AI Recommendation */}
        <section className="lg:col-span-7 flex flex-col gap-gutter-md">
          {/* 3 Balance Impact Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
            <article className="bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant">
                Available Balance
              </span>
              <p className="font-headline text-headline-md text-light-on-surface tabular-nums">
                {formatINR(remainingBalance)}
              </p>
              <span className="font-body text-body-sm text-light-on-surface-variant">
                Before purchase
              </span>
            </article>

            <article className="bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant">
                After Purchase
              </span>
              <p className={`font-headline text-headline-md tabular-nums ${afterColorClass}`}>
                {formatINR(afterPurchase)}
              </p>
              <span className="font-body text-body-sm text-light-on-surface-variant">
                Remaining for {daysLeftInMonth} {daysLeftInMonth === 1 ? 'day' : 'days'}
              </span>
            </article>

            <article className="bg-light-surface rounded-md border border-light-outline-variant p-5 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-xs">
              <span className="font-label text-label-md text-light-on-surface-variant">
                Remaining Money Used
              </span>
              <p className="font-headline text-headline-md text-light-primary tabular-nums">
                {pctUsed}%
              </p>
              <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                Of {formatINR(remainingBalance)} balance
              </span>
            </article>
          </div>

          {/* Budget & Savings Impact */}
          <article className="bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col gap-gutter-md">
            <div className="flex flex-wrap items-center justify-between gap-gutter-xs">
              <h2 className="font-headline text-title-md sm:text-headline-sm text-light-on-surface whitespace-nowrap">
                Budget &amp; Savings Impact
              </h2>
              <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
                {barUsedPct}% used • {bufferLeftPct}% buffer left
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden flex">
              <div
                className={`h-full transition-all duration-state-change ${impactBarColor}`}
                style={{ width: `${barUsedPct}%` }}
              />
              {bufferLeftPct > 0 && <div className="h-full bg-emerald-green flex-1" />}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-md">
              <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Impact on Monthly Budget
                </span>
                <p className="font-body text-body-md text-light-on-surface">{verdict.budgetImpact}</p>
              </div>
              <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface-variant">
                  Impact on Savings Goals
                </span>
                <p className="font-body text-body-md text-light-on-surface">
                  {verdict.savingsImpact}
                </p>
              </div>
            </div>
          </article>

          {aiError && (
            <div className="p-3 rounded-md bg-warning-container text-on-warning-container font-body text-body-sm flex items-center gap-gutter-sm">
              <span className="material-symbols-outlined text-[18px] shrink-0">info</span>
              <span>{aiError}</span>
            </div>
          )}

          {/* Active AI Purchase Recommendation */}
          <article
            className={`bg-light-surface rounded-md border-2 ${verdictBorderClass} p-6 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-sm`}
          >
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-label text-label-md text-light-on-surface-variant flex items-center gap-1.5">
                <span>AI Purchase Recommendation</span>
                {verdict.isAiGenerated && (
                  <span className="text-light-secondary font-label text-label-sm">• Gemini AI</span>
                )}
              </span>
              <span
                className={`px-3 py-1 rounded-full font-label text-label-md shrink-0 whitespace-nowrap ${verdictBadgeClass}`}
              >
                {verdict.verdict}
              </span>
            </div>
            <h3 className="font-headline text-headline-md text-light-on-surface">{verdict.title}</h3>
            <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
              {verdict.explanation}
            </p>
          </article>

          {/* Guide: The 3 Possible Recommendations */}
          <article className="bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-md">
            <h2 className="font-title text-title-md text-light-on-surface">
              How MoneyMate AI Recommends
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-gutter-sm">
              <div className="p-3.5 rounded bg-success-container text-on-success-container flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md flex items-center gap-gutter-xs">
                  <span className="material-symbols-outlined text-[16px]">check_circle</span>{' '}
                  Affordable
                </span>
                <p className="font-body text-body-sm">
                  Uses ≤ 25% of remaining balance without hurting your budget or savings.
                </p>
              </div>
              <div className="p-3.5 rounded bg-warning-container text-on-warning-container flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md flex items-center gap-gutter-xs">
                  <span className="material-symbols-outlined text-[16px]">schedule</span> Consider
                  Waiting
                </span>
                <p className="font-body text-body-sm">
                  Uses 26%–75% of remaining balance or slows down a savings goal.
                </p>
              </div>
              <div className="p-3.5 rounded bg-light-error-container text-light-on-error-container flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md flex items-center gap-gutter-xs">
                  <span className="material-symbols-outlined text-[16px]">cancel</span> Not
                  Recommended
                </span>
                <p className="font-body text-body-sm">
                  Exceeds remaining balance (&gt; 75%) or risks running out of essentials cash.
                </p>
              </div>
            </div>
          </article>
        </section>
      </div>
    </main>
  );
};
