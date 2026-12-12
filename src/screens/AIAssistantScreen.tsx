import React, { useEffect, useRef, useState } from 'react';
import { useFinance } from '../context/FinanceContext';
import { postAiEndpoint } from '../utils/aiApi';
import { formatINR } from '../utils/formatters';

interface AIAssistantScreenProps {
  pendingPrompt?: string | null;
  onPromptConsumed?: () => void;
}

const SUGGESTED_QUESTIONS = [
  'Where am I spending most of my money?',
  'How can I save ₹1,000 this month?',
  'Can I afford a new smartphone?',
  'Which expenses should I reduce?',
];

export const AIAssistantScreen: React.FC<AIAssistantScreenProps> = ({
  pendingPrompt,
  onPromptConsumed,
}) => {
  const {
    profile,
    remainingBalance,
    totalExpenses,
    currentMonthLabel,
    messages,
    snapshot,
    addChatMessage,
    clearChatMessages,
  } = useFinance();

  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const firstName = (profile?.displayName || 'Student').split(/\s+/)[0] || 'Student';
  const allowance = profile?.monthlyAllowance ?? 0;

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, sending]);

  const sendPrompt = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    setErrorMsg(null);
    setInput('');
    setSending(true);

    try {
      await addChatMessage('user', trimmed);

      const historyForApi = messages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const data = await postAiEndpoint<{ reply?: string }>(
        '/api/ai/chat',
        {
          message: trimmed,
          history: historyForApi,
          context: snapshot,
        },
        'Unable to get a response from MoneyMate AI.',
      );

      await addChatMessage('assistant', String(data.reply || ''));
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Failed to reach MoneyMate AI. Please try again.',
      );
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    if (pendingPrompt && !sending) {
      const prompt = pendingPrompt;
      onPromptConsumed?.();
      void sendPrompt(prompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingPrompt]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void sendPrompt(input);
  };

  return (
    <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24 lg:p-8 lg:pb-8 max-w-6xl w-full mx-auto flex flex-col gap-gutter-lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            AI Financial Assistant
          </h1>
          <p className="font-body text-body-md text-light-on-surface-variant">
            Ask anything about your {currentMonthLabel} spending, budgets, or savings goals.
          </p>
        </div>
        <span className="inline-flex w-fit items-center gap-gutter-xs px-3 py-1.5 rounded-full bg-success-container text-on-success-container font-label text-label-md whitespace-nowrap">
          <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
          Powered by Gemini AI
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-gutter-lg items-start">
        {/* Chat Container */}
        <section className="lg:col-span-7 bg-light-surface rounded-md border border-light-outline-variant shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col min-h-[540px]">
          {/* Chat Header */}
          <header className="px-6 py-4 border-b border-light-outline-variant flex items-center justify-between gap-gutter-sm">
            <div className="flex items-center gap-gutter-sm min-w-0">
              <div className="w-9 h-9 rounded-full bg-light-primary text-light-on-primary flex items-center justify-center shrink-0">
                <span className="material-symbols-outlined text-[18px]">smart_toy</span>
              </div>
              <div className="min-w-0">
                <h2 className="font-title text-title-md text-light-on-surface truncate">
                  MoneyMate AI
                </h2>
                <p className="font-body text-body-sm text-light-secondary truncate">
                  Synced with your {currentMonthLabel} transactions
                </p>
              </div>
            </div>
            <div className="flex items-center gap-gutter-sm shrink-0">
              <span className="font-mono text-mono-sm text-light-on-surface-variant tabular-nums">
                Bal: {formatINR(remainingBalance)}
              </span>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => void clearChatMessages()}
                  title="Clear chat history"
                  className="p-1.5 rounded text-light-on-surface-variant hover:bg-light-surface-container-low hover:text-light-primary transition-colors"
                  aria-label="Clear chat history"
                >
                  <span className="material-symbols-outlined text-[18px]">delete_sweep</span>
                </button>
              )}
            </div>
          </header>

          {/* Chat Messages */}
          <div
            ref={scrollRef}
            className="flex-1 p-6 flex flex-col gap-gutter-md overflow-y-auto max-h-[460px]"
          >
            {messages.length === 0 && (
              <div className="flex items-start gap-gutter-sm max-w-[85%]">
                <div className="w-8 h-8 rounded-full bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
                </div>
                <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                  <p className="font-body text-body-md text-light-on-surface text-pretty">
                    Hi {firstName}! You have spent{' '}
                    <strong className="font-semibold tabular-nums">{formatINR(totalExpenses)}</strong> of your{' '}
                    <strong className="font-semibold tabular-nums">
                      {formatINR(allowance)}
                    </strong>{' '}
                    monthly allowance, leaving{' '}
                    <strong className="font-semibold text-light-secondary tabular-nums">
                      {formatINR(remainingBalance)}
                    </strong>{' '}
                    for the rest of the month. How can I help you today?
                  </p>
                </div>
              </div>
            )}

            {messages.map((msg) =>
              msg.role === 'user' ? (
                <div
                  key={msg.id}
                  className="flex items-start justify-end gap-gutter-sm self-end max-w-[85%]"
                >
                  <div className="p-4 rounded-md bg-light-primary text-light-on-primary">
                    <p className="font-body text-body-md whitespace-pre-wrap">{msg.content}</p>
                  </div>
                </div>
              ) : (
                <div key={msg.id} className="flex items-start gap-gutter-sm max-w-[88%]">
                  <div className="w-8 h-8 rounded-full bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                    <span className="material-symbols-outlined text-[16px]">auto_awesome</span>
                  </div>
                  <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant flex flex-col gap-gutter-xs">
                    <p className="font-body text-body-md text-light-on-surface text-pretty whitespace-pre-wrap leading-relaxed">
                      {msg.content}
                    </p>
                  </div>
                </div>
              ),
            )}

            {sending && (
              <div className="flex items-start gap-gutter-sm max-w-[85%]">
                <div className="w-8 h-8 rounded-full bg-light-primary-container text-light-primary flex items-center justify-center shrink-0">
                  <span className="material-symbols-outlined text-[16px] animate-spin">progress_activity</span>
                </div>
                <div className="p-4 rounded-md bg-light-surface-container-low border border-light-outline-variant">
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    Analyzing your {currentMonthLabel} allowance and transactions...
                  </p>
                </div>
              </div>
            )}

            {errorMsg && (
              <div className="p-3.5 rounded-md bg-light-error-container text-light-on-error-container font-body text-body-sm flex items-start gap-gutter-sm">
                <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">error</span>
                <span>{errorMsg}</span>
              </div>
            )}
          </div>

          {/* Message Input */}
          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-light-outline-variant flex items-center gap-gutter-sm"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={sending}
              placeholder="Ask about your budget, savings, or a purchase..."
              required
              className="flex-1 px-4 py-2.5 rounded border border-light-outline-variant bg-light-surface-container-low text-light-on-surface font-body text-body-md focus:border-light-primary focus:ring-2 focus:ring-light-primary-container focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={sending || !input.trim()}
              aria-label="Send message"
              className="min-h-[44px] inline-flex items-center justify-center gap-gutter-xs px-5 py-2.5 rounded bg-light-primary text-light-on-primary font-label text-label-lg hover:bg-light-tertiary transition-colors duration-state-change shadow-sm disabled:opacity-60 shrink-0"
            >
              <span className="hidden sm:inline">Send</span>
              <span className="material-symbols-outlined text-[18px]">send</span>
            </button>
          </form>
        </section>

        {/* Suggested Questions Sidebar */}
        <aside className="lg:col-span-5 bg-light-surface rounded-md border border-light-outline-variant p-6 shadow-[0_1px_3px_rgba(20,43,79,0.06)] flex flex-col gap-gutter-md">
          <div>
            <h2 className="font-headline text-headline-sm text-light-on-surface">
              Suggested Questions
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Tap any prompt to ask MoneyMate AI
            </p>
          </div>

          <div className="flex flex-col gap-gutter-sm">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                disabled={sending}
                onClick={() => void sendPrompt(q)}
                className="text-left p-3.5 rounded border border-light-outline-variant bg-light-surface-container-low hover:border-light-primary hover:bg-light-primary-container/40 font-body text-body-sm text-light-on-surface transition-colors duration-state-change disabled:opacity-60"
              >
                &ldquo;{q}&rdquo;
              </button>
            ))}
          </div>

          <div className="pt-3 border-t border-light-outline-variant flex flex-col gap-gutter-xs">
            <span className="font-label text-label-md text-light-on-surface-variant">
              Live Financial Context
            </span>
            <div className="grid grid-cols-2 gap-gutter-sm">
              <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant block">
                  Spent
                </span>
                <span className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {formatINR(totalExpenses)}
                </span>
              </div>
              <div className="p-3 rounded bg-light-surface-container-low border border-light-outline-variant">
                <span className="font-body text-body-sm text-light-on-surface-variant block">
                  Remaining
                </span>
                <span className="font-label text-label-lg text-light-secondary tabular-nums">
                  {formatINR(remainingBalance)}
                </span>
              </div>
            </div>
          </div>
        </aside>
      </div>
    </main>
  );
};
