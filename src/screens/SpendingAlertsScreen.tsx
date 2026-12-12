import React from 'react';
import { useFinance } from '../context/FinanceContext';
import { PageId } from '../types';

interface SpendingAlertsScreenProps {
  onNavigate: (page: PageId, opts?: { aiPrompt?: string }) => void;
}

export const SpendingAlertsScreen: React.FC<SpendingAlertsScreenProps> = ({ onNavigate }) => {
  const { alerts, profile, currentMonthLabel, markAllAlertsRead } = useFinance();

  const highCount = alerts.filter((a) => a.severity === 'high').length;
  const mediumCount = alerts.filter((a) => a.severity === 'medium').length;
  const positiveCount = alerts.filter((a) => a.severity === 'positive').length;
  const alertsMarkedRead = Boolean(profile?.alertsMarkedRead);

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-6xl w-full mx-auto flex flex-col gap-gutter-lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Smart Spending Alerts
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Proactive warnings and AI-detected spending anomalies for {currentMonthLabel}.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void markAllAlertsRead()}
          disabled={alertsMarkedRead}
          className="min-h-[44px] inline-flex items-center justify-center gap-gutter-xs px-4 py-2 rounded bg-light-surface text-light-primary border border-light-outline-variant font-label text-label-md hover:bg-light-surface-container-low transition-colors duration-state-change disabled:opacity-60 shrink-0"
        >
          <span className="material-symbols-outlined text-[18px]">done_all</span>
          <span>{alertsMarkedRead ? 'All caught up' : 'Mark all as read'}</span>
        </button>
      </div>

      {/* Priority Summary Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-md">
        <div className="bg-light-surface rounded-md border border-light-outline-variant p-4 flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">
              High Priority
            </span>
            <p className="font-headline text-headline-md text-light-error tabular-nums">
              {highCount} {highCount === 1 ? 'Alert' : 'Alerts'}
            </p>
          </div>
          <span className="w-10 h-10 rounded-full bg-light-error-container text-light-on-error-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">error</span>
          </span>
        </div>

        <div className="bg-light-surface rounded-md border border-light-outline-variant p-4 flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">
              Medium Warnings
            </span>
            <p className="font-headline text-headline-md text-on-warning-container tabular-nums">
              {mediumCount} {mediumCount === 1 ? 'Alert' : 'Alerts'}
            </p>
          </div>
          <span className="w-10 h-10 rounded-full bg-warning-container text-on-warning-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">warning</span>
          </span>
        </div>

        <div className="bg-light-surface rounded-md border border-light-outline-variant p-4 flex items-center justify-between">
          <div>
            <span className="font-label text-label-md text-light-on-surface-variant">
              Monthly Insights
            </span>
            <p className="font-headline text-headline-md text-light-secondary tabular-nums">
              {positiveCount} Positive
            </p>
          </div>
          <span className="w-10 h-10 rounded-full bg-success-container text-on-success-container flex items-center justify-center">
            <span className="material-symbols-outlined text-[20px]">auto_awesome</span>
          </span>
        </div>
      </section>

      {/* Alerts Feed */}
      <section aria-label="Alerts List" className="flex flex-col gap-gutter-md">
        {alerts.map((alert) => {
          const isHigh = alert.severity === 'high';
          const isMedium = alert.severity === 'medium';

          const cardBorder = isHigh ? 'border-light-error' : 'border-light-outline-variant';
          const iconBg = isHigh
            ? 'bg-light-error-container text-light-on-error-container'
            : isMedium
              ? 'bg-warning-container text-on-warning-container'
              : 'bg-success-container text-on-success-container';

          const badgeClass = isHigh
            ? 'bg-light-error-container text-light-on-error-container'
            : isMedium
              ? 'bg-warning-container text-on-warning-container'
              : 'bg-success-container text-on-success-container';

          const ctaClass =
            alert.ctaVariant === 'primary'
              ? 'bg-light-primary text-light-on-primary hover:bg-light-tertiary'
              : alert.ctaVariant === 'secondary'
                ? 'bg-light-secondary text-light-on-secondary hover:bg-emerald-green'
                : 'bg-light-surface text-light-primary border border-light-outline-variant hover:bg-light-surface-container-low';

          return (
            <article
              key={alert.id}
              className={`bg-light-surface rounded-md border ${cardBorder} p-5 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md`}
            >
              <div className="flex items-start gap-gutter-md">
                <span
                  className={`w-10 h-10 rounded flex items-center justify-center shrink-0 ${iconBg}`}
                >
                  <span className="material-symbols-outlined text-[20px]">{alert.icon}</span>
                </span>
                <div className="flex flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-sm">
                    <span className={`px-2.5 py-0.5 rounded-full font-label text-label-md ${badgeClass}`}>
                      {alert.badge}
                    </span>
                    <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                      {alert.dateLabel}
                    </span>
                  </div>
                  <h2 className="font-title text-title-md text-light-on-surface text-balance">
                    {alert.title}
                  </h2>
                  <p className="font-body text-body-md text-light-on-surface-variant text-pretty">
                    {alert.description}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  onNavigate(alert.ctaPage, alert.promptForAi ? { aiPrompt: alert.promptForAi } : undefined)
                }
                className={`shrink-0 inline-flex items-center justify-center px-4 py-2 rounded font-label text-label-md transition-colors duration-state-change whitespace-nowrap ${ctaClass}`}
              >
                {alert.ctaLabel}
              </button>
            </article>
          );
        })}

        {alerts.length === 0 && (
          <div className="bg-light-surface rounded-md border border-light-outline-variant p-10 text-center flex flex-col items-center gap-gutter-sm">
            <span className="w-12 h-12 rounded-full bg-success-container text-on-success-container flex items-center justify-center">
              <span className="material-symbols-outlined text-[24px]">check_circle</span>
            </span>
            <h2 className="font-title text-title-md text-light-on-surface">
              No spending warnings right now
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Your expenses are comfortably within all category limits.
            </p>
          </div>
        )}
      </section>
    </main>
  );
};
