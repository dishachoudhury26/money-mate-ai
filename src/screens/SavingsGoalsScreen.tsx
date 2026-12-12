import React, { useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { SavingsGoal, SCHEMA_LIMITS } from '../types';
import { roundCurrency } from '../utils/budgetAnalytics';
import {
  computeWeeklySuggestion,
  formatDateShort,
  formatINR,
  isValidCalendarDate,
} from '../utils/formatters';

function getDefaultGoalTargetDate(): string {
  const d = new Date();
  d.setMonth(d.getMonth() + 6);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseRupeeValue(raw: string): number {
  const cleaned = raw.replace(/[₹,\s]/g, '').trim();
  if (!cleaned) return 0;
  return Number(cleaned);
}

export const SavingsGoalsScreen: React.FC = () => {
  const { goals, totalGoalsSaved, totalGoalsTarget, addGoal, contributeToGoal, deleteGoal } =
    useFinance();

  const goalNameRef = useRef<HTMLInputElement>(null);

  // Create form state
  const [name, setName] = useState('');
  const [targetAmount, setTargetAmount] = useState('');
  const [savedAmount, setSavedAmount] = useState('');
  const [targetDate, setTargetDate] = useState(() => getDefaultGoalTargetDate());
  const [formError, setFormError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Contribute modal state
  const [contributingGoal, setContributingGoal] = useState<SavingsGoal | null>(null);
  const [contributionAmount, setContributionAmount] = useState('500');
  const [contributionError, setContributionError] = useState<string | null>(null);
  const [savingContribution, setSavingContribution] = useState(false);

  // Delete confirmation state
  const [deletingGoal, setDeletingGoal] = useState<SavingsGoal | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  const handleCreateGoal = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = name.trim();
    const tAmt = parseRupeeValue(targetAmount);
    const sAmt = savedAmount.trim() === '' ? 0 : parseRupeeValue(savedAmount);

    if (!trimmedName) {
      setFormError('Please enter a goal name.');
      return;
    }
    if (!Number.isFinite(tAmt) || tAmt < 100 || tAmt > 100000000) {
      setFormError('Target amount must be between ₹100 and ₹10,00,00,000.');
      return;
    }
    if (!Number.isFinite(sAmt) || sAmt < 0 || sAmt > 100000000) {
      setFormError('Current saved amount must be ₹0 or greater.');
      return;
    }
    if (!isValidCalendarDate(targetDate)) {
      setFormError('Please choose a valid target date.');
      return;
    }

    const lower = trimmedName.toLowerCase();
    const inferredIcon = lower.includes('laptop')
      ? 'laptop_mac'
      : lower.includes('phone')
        ? 'smartphone'
        : lower.includes('book') || lower.includes('tuition') || lower.includes('semester')
          ? 'menu_book'
          : lower.includes('trip') || lower.includes('travel') || lower.includes('abroad')
            ? 'flight'
            : lower.includes('emergency')
              ? 'shield'
              : 'savings';

    setCreating(true);
    try {
      await addGoal({
        name: trimmedName,
        targetAmount: roundCurrency(tAmt),
        savedAmount: roundCurrency(Math.max(0, sAmt)),
        targetDate,
        icon: inferredIcon,
      });
      setName('');
      setTargetAmount('');
      setSavedAmount('');
      setTargetDate(getDefaultGoalTargetDate());
    } catch (err) {
      setFormError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Unable to create savings goal. Please try again.',
      );
    } finally {
      setCreating(false);
    }
  };

  const handleContribute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contributingGoal) return;
    setContributionError(null);
    const amt = parseRupeeValue(contributionAmount);
    if (!Number.isFinite(amt) || amt <= 0 || amt > 10000000) {
      setContributionError('Please enter a contribution between ₹1 and ₹1,00,00,000.');
      return;
    }
    setSavingContribution(true);
    try {
      await contributeToGoal(contributingGoal.id, roundCurrency(amt));
      setContributingGoal(null);
      setContributionAmount('500');
    } catch (err) {
      setContributionError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Unable to record contribution. Please try again.',
      );
    } finally {
      setSavingContribution(false);
    }
  };

  const handleConfirmDeleteGoal = async () => {
    if (!deletingGoal || deletingBusy) return;
    setDeletingBusy(true);
    try {
      await deleteGoal(deletingGoal.id);
      setDeletingGoal(null);
    } catch (err) {
      setFormError(
        err instanceof Error && !err.message.startsWith('{')
          ? err.message
          : 'Unable to delete savings goal. Please try again.',
      );
      setDeletingGoal(null);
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
            Savings Goals
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Turn small weekly contributions into big student milestones.
          </p>
        </div>
        <button
          type="button"
          onClick={() => goalNameRef.current?.focus()}
          className="min-h-[44px] inline-flex items-center justify-center gap-gutter-xs px-5 py-2.5 rounded-md bg-light-secondary text-light-on-secondary font-label text-label-lg hover:bg-emerald-green transition-colors duration-state-change shadow-sm shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">add</span>
          <span>Create Savings Goal</span>
        </button>
      </div>

      {/* 3-Metric Summary Strip */}
      <section aria-label="Savings Summary" className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">Total Saved</span>
            <p className="font-headline text-headline-md text-light-secondary tabular-nums">
              {formatINR(totalGoalsSaved)}
            </p>
          </div>
          <span className="w-9 h-9 rounded-md bg-success-container text-on-success-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">savings</span>
          </span>
        </article>

        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">Active Goals</span>
            <p className="font-headline text-headline-md text-light-on-surface tabular-nums">
              {goals.length}
            </p>
          </div>
          <span className="w-9 h-9 rounded-md bg-light-primary-container text-light-primary flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">flag</span>
          </span>
        </article>

        <article className="bg-light-surface rounded-md border border-light-outline-variant p-4 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">
              Combined Target
            </span>
            <p className="font-headline text-headline-md text-light-on-surface tabular-nums">
              {formatINR(totalGoalsTarget)}
            </p>
          </div>
          <span className="w-9 h-9 rounded-md bg-light-tertiary-container text-light-on-tertiary-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">track_changes</span>
          </span>
        </article>
      </section>

      {/* Create New Goal Form */}
      <section className="bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)]">
        <h2 className="font-headline text-headline-sm text-light-on-surface mb-4">
          Create a New Goal
        </h2>
        {formError && (
          <div
            role="alert"
            className="mb-4 p-3 rounded bg-light-error-container text-light-on-error-container font-body text-body-sm flex items-start gap-2"
          >
            <span className="material-symbols-outlined text-[18px] text-light-error shrink-0">
              error
            </span>
            <span>{formError}</span>
          </div>
        )}
        <form
          onSubmit={handleCreateGoal}
          noValidate
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-gutter-md items-end"
        >
          <label className="lg:col-span-3 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">Goal name</span>
            <input
              ref={goalNameRef}
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (formError) setFormError(null);
              }}
              maxLength={SCHEMA_LIMITS.GOAL_NAME_MAX}
              placeholder="e.g., Semester Abroad Fund"
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            />
          </label>

          <label className="lg:col-span-3 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">Target amount (₹)</span>
            <input
              type="text"
              inputMode="decimal"
              value={targetAmount}
              onChange={(e) => {
                setTargetAmount(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="15000"
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            />
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">Current saved (₹)</span>
            <input
              type="text"
              inputMode="decimal"
              value={savedAmount}
              onChange={(e) => {
                setSavedAmount(e.target.value);
                if (formError) setFormError(null);
              }}
              placeholder="0"
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            />
          </label>

          <label className="lg:col-span-2 flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface">Target date</span>
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              required
              className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
            />
          </label>

          <div className="lg:col-span-2">
            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[44px] inline-flex items-center justify-center px-4 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change shadow-sm disabled:opacity-60"
            >
              {creating ? 'Saving...' : 'Save Goal'}
            </button>
          </div>
        </form>
      </section>

      {/* Savings Goals Grid */}
      <section
        aria-label="Active Savings Goals"
        className="grid grid-cols-1 md:grid-cols-2 gap-gutter-lg items-stretch"
      >
        {goals.map((goal) => {
          const pct =
            goal.targetAmount > 0
              ? Math.min(100, Math.round((goal.savedAmount / goal.targetAmount) * 100))
              : 0;
          const left = Math.max(0, goal.targetAmount - goal.savedAmount);
          const weekly = computeWeeklySuggestion(goal.savedAmount, goal.targetAmount, goal.targetDate);
          const isEmerald = pct >= 45;

          const iconWrapClass =
            goal.icon === 'smartphone'
              ? 'bg-light-tertiary-container text-light-on-tertiary-container'
              : isEmerald
                ? 'bg-success-container text-on-success-container'
                : 'bg-light-primary-container text-light-primary';

          const pctBadgeClass = isEmerald
            ? 'bg-success-container text-on-success-container'
            : 'bg-light-primary-container text-light-on-primary-container';

          const barFillClass = isEmerald ? 'bg-emerald-green' : 'bg-light-primary';
          const tipBoxClass = isEmerald
            ? 'text-light-secondary bg-success-container/60'
            : 'text-light-primary bg-light-primary-container/60';

          return (
            <article
              key={goal.id}
              className="h-full bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_2px_rgba(20,43,79,0.04),0_6px_16px_rgba(20,43,79,0.04)] flex flex-col justify-between gap-gutter-md"
            >
              <header className="flex items-start justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className={`w-11 h-11 rounded-md flex items-center justify-center shrink-0 ${iconWrapClass}`}
                  >
                    <span className="material-symbols-outlined text-[22px]">{goal.icon}</span>
                  </span>
                  <div>
                    <h3 className="font-title text-title-md text-light-on-surface">{goal.name}</h3>
                    <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                      Target date: {formatDateShort(goal.targetDate)}
                    </p>
                  </div>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full font-label text-label-md tabular-nums ${pctBadgeClass}`}
                >
                  {pct}%
                </span>
              </header>

              <div className="flex flex-col gap-gutter-sm">
                <div className="w-full h-2.5 rounded-full bg-light-surface-container-high overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-state-change ${barFillClass}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex items-center justify-between font-body text-body-md tabular-nums">
                  <span className="text-light-on-surface font-semibold">
                    {formatINR(goal.savedAmount)} saved
                  </span>
                  <span className="text-light-on-surface-variant">
                    of {formatINR(goal.targetAmount)}
                  </span>
                </div>
                <p className={`font-body text-body-sm px-3 py-2 rounded text-balance ${tipBoxClass}`}>
                  {left === 0 ? (
                    <>
                      Goal reached! You hit your{' '}
                      <strong className="font-semibold tabular-nums">
                        {formatINR(goal.targetAmount)}
                      </strong>{' '}
                      milestone.
                    </>
                  ) : (
                    <>
                      Weekly suggestion: Save{' '}
                      <strong className="font-semibold tabular-nums">{formatINR(weekly)}/week</strong>{' '}
                      {pct >= 70 ? '— almost there!' : 'to reach your goal on time.'}
                    </>
                  )}
                </p>
              </div>

              <footer className="pt-3 border-t border-light-outline-variant flex items-center justify-between gap-gutter-sm">
                <div className="flex items-center gap-gutter-sm">
                  <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                    {formatINR(left)} left
                  </span>
                  <button
                    type="button"
                    onClick={() => setDeletingGoal(goal)}
                    aria-label={`Delete ${goal.name}`}
                    className="p-1 rounded text-light-on-surface-variant hover:text-light-error hover:bg-light-error-container/40 transition-colors"
                  >
                    <span className="material-symbols-outlined text-[16px]">delete</span>
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setContributionError(null);
                    setContributingGoal(goal);
                    setContributionAmount(String(Math.min(500, Math.max(100, left || 500))));
                  }}
                  className="inline-flex items-center gap-gutter-xs px-4 py-2 rounded bg-light-primary text-light-on-primary font-label text-label-md hover:bg-light-tertiary transition-colors duration-state-change whitespace-nowrap"
                >
                  <span className="material-symbols-outlined text-[16px]">add</span> Add Contribution
                </button>
              </footer>
            </article>
          );
        })}
        {goals.length === 0 && (
          <div className="md:col-span-2 bg-light-surface rounded-md border border-dashed border-light-outline-variant p-10 text-center flex flex-col items-center gap-gutter-sm">
            <span className="w-12 h-12 rounded-full bg-success-container text-on-success-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">savings</span>
            </span>
            <h2 className="font-title text-title-md text-light-on-surface">No savings goals yet</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant max-w-md">
              Use the form above to add your first savings goal and get weekly savings suggestions.
            </p>
          </div>
        )}
      </section>

      {/* Add Contribution Modal */}
      {contributingGoal && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !savingContribution && setContributingGoal(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="contribute-modal-title"
        >
          <div
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-md p-6 flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div>
                <h2
                  id="contribute-modal-title"
                  className="font-headline text-headline-sm text-light-on-surface"
                >
                  Add Contribution
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  {contributingGoal.name} • {formatINR(contributingGoal.savedAmount)} of{' '}
                  {formatINR(contributingGoal.targetAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setContributingGoal(null)}
                aria-label="Close contribution modal"
                className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low"
              >
                <span className="material-symbols-outlined text-[20px]">close</span>
              </button>
            </div>

            {contributionError && (
              <div
                role="alert"
                className="p-3 rounded bg-light-error-container text-light-on-error-container font-body text-body-sm flex items-start gap-2"
              >
                <span className="material-symbols-outlined text-[18px] text-light-error shrink-0">
                  error
                </span>
                <span>{contributionError}</span>
              </div>
            )}

            <form onSubmit={handleContribute} noValidate className="flex flex-col gap-gutter-md">
              <div className="flex flex-wrap gap-gutter-xs">
                {[100, 250, 500, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setContributionAmount(String(preset))}
                    className={`px-3 py-1.5 rounded-full font-label text-label-md tabular-nums transition-colors ${
                      parseRupeeValue(contributionAmount) === preset
                        ? 'bg-light-secondary text-light-on-secondary'
                        : 'bg-success-container text-on-success-container hover:opacity-90'
                    }`}
                  >
                    +₹{preset.toLocaleString('en-IN')}
                  </button>
                ))}
              </div>

              <label className="flex flex-col gap-gutter-xs">
                <span className="font-label text-label-md text-light-on-surface">
                  Contribution amount (₹)
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={contributionAmount}
                  onChange={(e) => {
                    setContributionAmount(e.target.value);
                    if (contributionError) setContributionError(null);
                  }}
                  required
                  className="w-full px-3.5 py-2.5 rounded border border-light-outline-variant bg-light-surface text-light-on-surface font-body text-body-md tabular-nums focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none"
                />
              </label>

              <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
                <button
                  type="button"
                  onClick={() => setContributingGoal(null)}
                  className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingContribution}
                  className="px-5 py-2 rounded bg-light-secondary text-light-on-secondary font-label text-label-md hover:bg-emerald-green disabled:opacity-60"
                >
                  {savingContribution ? 'Adding...' : 'Add to Goal'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Goal Confirmation Modal */}
      {deletingGoal && (
        <div
          className="fixed inset-0 z-50 bg-light-scrim/50 flex items-center justify-center p-4"
          onClick={() => !deletingBusy && setDeletingGoal(null)}
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-goal-title"
        >
          <div
            className="bg-light-surface rounded-md border border-light-outline-variant shadow-lg w-full max-w-sm p-6 flex flex-col gap-gutter-md"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-gutter-sm">
              <span className="w-10 h-10 rounded-md bg-light-error-container text-light-error flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">delete</span>
              </span>
              <div>
                <h2
                  id="delete-goal-title"
                  className="font-headline text-headline-sm text-light-on-surface"
                >
                  Delete Savings Goal?
                </h2>
                <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
                  Remove &ldquo;{deletingGoal.name}&rdquo; ({formatINR(deletingGoal.savedAmount)} saved)? This action cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-gutter-sm pt-2 border-t border-light-outline-variant">
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => setDeletingGoal(null)}
                className="px-4 py-2 rounded bg-light-surface text-light-on-surface border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingBusy}
                onClick={() => void handleConfirmDeleteGoal()}
                className="px-4 py-2 rounded bg-light-error text-light-on-error font-label text-label-md hover:opacity-90 disabled:opacity-60"
              >
                {deletingBusy ? 'Deleting...' : 'Delete Goal'}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
};
