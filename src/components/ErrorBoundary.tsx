import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected application error occurred.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      let displayMessage = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message);
        if (parsed && typeof parsed.error === 'string') {
          displayMessage = `${parsed.error} (${parsed.operationType} on ${parsed.path || 'database'})`;
        }
      } catch {
        // plain string message
      }

      return (
        <div className="min-h-screen bg-light-background flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-sm flex flex-col gap-gutter-md">
            <div className="flex items-center gap-gutter-sm">
              <span className="w-10 h-10 rounded-md bg-light-error-container text-light-on-error-container flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[20px]">error</span>
              </span>
              <div>
                <h1 className="font-headline text-headline-sm text-light-on-surface">
                  Something went wrong
                </h1>
                <p className="font-body text-body-sm text-light-on-surface-variant">
                  MoneyMate AI encountered an unexpected issue.
                </p>
              </div>
            </div>
            <p className="font-body text-body-sm text-light-on-surface-variant bg-light-surface-container-low p-3 rounded border border-light-outline-variant break-words">
              {displayMessage}
            </p>
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="w-full py-2.5 px-4 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change"
            >
              Reload MoneyMate AI
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
