import 'dotenv/config';
import crypto from 'crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createClient, type SupabaseClient, type User as SupabaseUser } from '@supabase/supabase-js';
import {
  GoogleGenAI,
  ThinkingLevel,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

export const MODEL_NAME = 'gemini-4-hydrogen';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';

const EXPENSE_CATEGORIES = [
  'Food',
  'Transport',
  'Education',
  'Shopping',
  'Entertainment',
  'Healthcare',
  'Others',
] as const;
type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

const PAYMENT_METHODS = ['UPI', 'Debit', 'Cash', 'Card'] as const;
type PaymentMethod = (typeof PAYMENT_METHODS)[number];

const LIMITS = {
  DISPLAY_NAME_MAX: 80,
  EMAIL_MAX: 160,
  PROGRAM_MAX: 60,
  EXPENSE_TITLE_MAX: 120,
  EXPENSE_DESC_MAX: 300,
  GOAL_NAME_MAX: 80,
  ICON_MAX: 40,
  CHAT_CONTENT_MAX: 4000,
  MAX_MONEY: 10_000_000,
  MAX_GOAL_MONEY: 100_000_000,
} as const;

interface SupabaseConfig {
  url: string;
  anonKey: string;
  serviceRoleKey: string | null;
}

export function getSupabaseConfig(): SupabaseConfig | null {
  const url = (process.env.SUPABASE_URL || '').trim();
  const anonKey = (process.env.SUPABASE_ANON_KEY || '').trim();
  const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim() || null;

  if (
    !url ||
    !anonKey ||
    url.includes('your-project') ||
    anonKey.includes('your-supabase') ||
    !/^https?:\/\/.+/i.test(url)
  ) {
    return null;
  }

  return { url, anonKey, serviceRoleKey };
}

function createAnonSupabaseClient(cfg: SupabaseConfig): SupabaseClient {
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function createUserSupabaseClient(cfg: SupabaseConfig, accessToken: string): SupabaseClient {
  return createClient(cfg.url, cfg.anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
}

function createAdminSupabaseClient(cfg: SupabaseConfig): SupabaseClient | null {
  if (!cfg.serviceRoleKey) return null;
  return createClient(cfg.url, cfg.serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}

function requireSupabaseConfigured(res: Response): SupabaseConfig | null {
  const cfg = getSupabaseConfig();
  if (!cfg) {
    res.status(503).json({
      error:
        'Supabase is not configured yet. Add SUPABASE_URL and SUPABASE_ANON_KEY in your environment variables / Settings > Secrets and run supabase_schema.sql in your Supabase SQL Editor.',
    });
    return null;
  }
  return cfg;
}

async function requireSupabaseAuth(req: Request, res: Response, next: NextFunction) {
  const cfg = requireSupabaseConfigured(res);
  if (!cfg) return;

  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in to use MoneyMate AI.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  if (!token || token.length > 8192) {
    res.status(401).json({ error: 'Authentication required. Please sign in to use MoneyMate AI.' });
    return;
  }

  try {
    const anonClient = createAnonSupabaseClient(cfg);
    const { data, error } = await anonClient.auth.getUser(token);
    if (error || !data?.user) {
      res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
      return;
    }

    res.locals.uid = data.user.id;
    res.locals.userEmail = data.user.email || '';
    res.locals.supabaseUser = data.user;
    res.locals.supabase = createUserSupabaseClient(cfg, token);
    res.locals.supabaseConfig = cfg;
    next();
  } catch {
    res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
  }
}

// Per-UID sliding-window rate limiter for AI endpoints (30 requests per 60s)
const AI_RATE_WINDOW_MS = 60_000;
const AI_RATE_MAX_REQUESTS = 30;
const aiRateBuckets = new Map<string, number[]>();

function enforceAiRateLimit(req: Request, res: Response, next: NextFunction) {
  const uid = typeof res.locals.uid === 'string' ? res.locals.uid : req.ip || 'unknown';
  const now = Date.now();
  const cutoff = now - AI_RATE_WINDOW_MS;
  const recent = (aiRateBuckets.get(uid) || []).filter((ts) => ts > cutoff);

  if (recent.length >= AI_RATE_MAX_REQUESTS) {
    const retryAfterSec = Math.max(1, Math.ceil((recent[0] + AI_RATE_WINDOW_MS - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: `Too many AI requests. Please wait ${retryAfterSec} seconds and try again.`,
    });
    return;
  }

  recent.push(now);
  aiRateBuckets.set(uid, recent);
  if (aiRateBuckets.size > 500) {
    for (const [key, timestamps] of aiRateBuckets.entries()) {
      if (timestamps.every((ts) => ts <= cutoff)) {
        aiRateBuckets.delete(key);
      }
    }
  }
  next();
}

export function getConfiguredApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return raw;
}

function getAiClient(): GoogleGenAI {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your API key in environment variables / Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === 'object') {
    const rec = err as Record<string, unknown>;
    if (typeof rec.status === 'number') return rec.status;
    if (typeof rec.statusCode === 'number') return rec.statusCode;
    if (typeof rec.code === 'number') return rec.code;
  }
  return undefined;
}

function isTransientServerError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return /UNAVAILABLE|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed|503|502|504/i.test(raw);
}

function isQuotaOrHighDemandError(err: unknown): boolean {
  const status = extractErrorStatus(err);
  if (status === 429 || status === 503) {
    return true;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|UNAVAILABLE|high demand|quota|429|503/i.test(raw);
}

const REQUEST_TIMEOUT_MS = 25_000;
const PRIMARY_COOLDOWN_MS = 60_000;
let primaryCooldownUntil = 0;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function callModelWithBackoff(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
  maxRetries = 2,
): Promise<GenerateContentResponse> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(
        ai.models.generateContent(params),
        REQUEST_TIMEOUT_MS,
        `Model ${params.model}`,
      );
    } catch (err) {
      lastError = err;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const retryable = isTransientServerError(err) || rawMsg.includes('timed out');
      if (attempt < maxRetries && retryable) {
        const delayMs = 500 * Math.pow(2, attempt) + Math.floor(Math.random() * 150);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function generateContentWithRetry(
  ai: GoogleGenAI,
  params: GenerateContentParameters,
): Promise<GenerateContentResponse> {
  const useFallbackDirectly =
    params.model !== FALLBACK_MODEL_NAME && Date.now() < primaryCooldownUntil;

  if (!useFallbackDirectly) {
    try {
      return await callModelWithBackoff(ai, params, 2);
    } catch (firstErr) {
      const rawMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
      const shouldFallback =
        params.model !== FALLBACK_MODEL_NAME &&
        (isQuotaOrHighDemandError(firstErr) ||
          isTransientServerError(firstErr) ||
          extractErrorStatus(firstErr) === 404 ||
          /NOT_FOUND/i.test(rawMsg) ||
          rawMsg.includes('timed out'));

      if (!shouldFallback) {
        throw firstErr;
      }

      if (isQuotaOrHighDemandError(firstErr)) {
        primaryCooldownUntil = Date.now() + PRIMARY_COOLDOWN_MS;
      }

      console.log(
        `MoneyMate AI routed request to ${FALLBACK_MODEL_NAME} because ${params.model} was temporarily unavailable.`,
      );
    }
  }

  const fallbackConfig = params.config ? { ...params.config } : undefined;
  if (fallbackConfig && 'thinkingConfig' in fallbackConfig) {
    delete fallbackConfig.thinkingConfig;
  }

  return await callModelWithBackoff(
    ai,
    {
      ...params,
      model: FALLBACK_MODEL_NAME,
      config: fallbackConfig,
    },
    2,
  );
}

function extractReplyText(response: GenerateContentResponse): string {
  const direct = (response.text || '').trim();
  if (direct) return direct;
  const parts = response.candidates?.[0]?.content?.parts;
  if (Array.isArray(parts)) {
    return parts
      .map((p) => (typeof p?.text === 'string' ? p.text : ''))
      .join('')
      .trim();
  }
  return '';
}

function parseJsonResponse(response: GenerateContentResponse): Record<string, unknown> {
  const raw = extractReplyText(response);
  const stripped = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const parsed = JSON.parse(stripped || '{}');
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Expected JSON object from Gemini response');
  }
  return parsed as Record<string, unknown>;
}

function formatErrorMessage(err: unknown): { status: number; message: string } {
  const status = extractErrorStatus(err);
  const raw = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim();

  if (
    status === 401 ||
    status === 403 ||
    /API_KEY_INVALID|API key not valid|PERMISSION_DENIED|UNAUTHENTICATED|GEMINI_API_KEY is not configured/i.test(
      raw,
    )
  ) {
    console.log(`MoneyMate AI auth/config notice (model=${MODEL_NAME}, status=${status ?? 403}): ${raw}`);
    return {
      status: 403,
      message:
        'Unable to authenticate with Gemini AI. Please check that a valid GEMINI_API_KEY is configured in environment variables / Settings > Secrets.',
    };
  }
  if (status === 400 || /INVALID_ARGUMENT|BAD_REQUEST/i.test(raw)) {
    console.log(`MoneyMate AI bad request (model=${MODEL_NAME}, status=400): ${raw}`);
    return {
      status: 400,
      message: 'The AI request could not be processed due to invalid input. Please rephrase and try again.',
    };
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|quota|rate limit/i.test(raw)) {
    console.log(`MoneyMate AI rate limit (model=${MODEL_NAME}, status=${status ?? 429}): ${raw}`);
    return {
      status: 429,
      message:
        'Gemini AI quota or rate limit was reached. Please wait a moment and try again, or check your API key quota.',
    };
  }
  if (status === 404 || /NOT_FOUND|is not found|404/i.test(raw)) {
    console.error(`MoneyMate AI model error (model=${MODEL_NAME}, status=${status ?? 404}): ${raw}`);
    return {
      status: 502,
      message: 'The configured AI model could not be reached. Please try again shortly.',
    };
  }
  if (
    status === 503 ||
    status === 504 ||
    /UNAVAILABLE|DEADLINE_EXCEEDED|ETIMEDOUT|timed out|fetch failed/i.test(raw)
  ) {
    console.log(`MoneyMate AI temporary upstream notice (model=${MODEL_NAME}, status=${status ?? 503}): ${raw}`);
    return {
      status: 503,
      message: 'Gemini AI is temporarily busy or unreachable. Please try again in a few seconds.',
    };
  }
  console.error(`MoneyMate AI route error (model=${MODEL_NAME}, status=${status ?? 'unknown'}): ${raw}`);
  return {
    status: 500,
    message: 'An unexpected error occurred while contacting MoneyMate AI. Please try again.',
  };
}

function sanitizeText(value: unknown, maxLen: number, fallback = ''): string {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeFiniteNumber(value: unknown, fallback = 0, min = -100000000, max = 100000000): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
}

function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100;
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() + 1 === m && dt.getUTCDate() === d;
}

function generateId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
}

function normalizeCategoryBudgets(raw: unknown): Record<ExpenseCategory, number> {
  const source = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const result = {} as Record<ExpenseCategory, number>;
  for (const cat of EXPENSE_CATEGORIES) {
    const val = Number(source[cat] ?? source[cat.toLowerCase()] ?? 0);
    result[cat] = Number.isFinite(val) && val >= 0 ? roundCurrency(val) : 0;
  }
  return result;
}

function mapProfileRow(row: Record<string, unknown>) {
  return {
    uid: String(row.id),
    displayName: String(row.display_name || 'Student'),
    email: String(row.email || ''),
    program: String(row.program || 'Student'),
    monthlyAllowance: Number(row.monthly_allowance ?? 0),
    monthlySavings: Number(row.monthly_savings ?? 0),
    alertsMarkedRead: Boolean(row.alerts_marked_read),
    seededDemo: Boolean(row.seeded_demo),
  };
}

function mapExpenseRow(row: Record<string, unknown>) {
  const rawCategory = String(row.category || 'Others') as ExpenseCategory;
  const rawMethod = String(row.payment_method || 'UPI') as PaymentMethod;
  const createdMs = row.created_at ? Date.parse(String(row.created_at)) : 0;
  return {
    id: String(row.id),
    ownerId: String(row.user_id),
    title: String(row.title || 'Expense'),
    description: String(row.description || ''),
    category: EXPENSE_CATEGORIES.includes(rawCategory) ? rawCategory : 'Others',
    amount: Number(row.amount ?? 0),
    date: String(row.date || ''),
    paymentMethod: PAYMENT_METHODS.includes(rawMethod) ? rawMethod : 'UPI',
    createdAtMs: Number.isFinite(createdMs) ? createdMs : 0,
  };
}

function mapBudgetRow(row: Record<string, unknown>) {
  const createdMs = row.created_at ? Date.parse(String(row.created_at)) : 0;
  const updatedMs = row.updated_at ? Date.parse(String(row.updated_at)) : 0;
  return {
    id: String(row.id),
    ownerId: String(row.user_id),
    month: Number(row.month),
    year: Number(row.year),
    totalBudget: roundCurrency(Number(row.total_budget ?? 0)),
    categoryBudgets: normalizeCategoryBudgets(row.category_budgets),
    createdAtMs: Number.isFinite(createdMs) ? createdMs : 0,
    updatedAtMs: Number.isFinite(updatedMs) ? updatedMs : 0,
  };
}

function mapGoalRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    ownerId: String(row.user_id),
    name: String(row.name || ''),
    targetAmount: Number(row.target_amount ?? 0),
    savedAmount: Number(row.saved_amount ?? 0),
    targetDate: String(row.target_date || ''),
    icon: String(row.icon || 'savings'),
  };
}

function mapChatRow(row: Record<string, unknown>) {
  const createdMs = row.created_at ? Date.parse(String(row.created_at)) : 0;
  return {
    id: String(row.id),
    ownerId: String(row.user_id),
    role: row.role === 'user' ? ('user' as const) : ('assistant' as const),
    content: String(row.content || ''),
    createdAtMs: Number.isFinite(createdMs) ? createdMs : Date.now(),
  };
}

function mapSupabaseDbError(error: { code?: string; message?: string } | null): { status: number; message: string } {
  const msg = error?.message || 'Database request failed.';
  if (error?.code === '42P01' || /relation .* does not exist/i.test(msg)) {
    return {
      status: 500,
      message: 'Database tables are missing. Please run supabase_schema.sql in your Supabase SQL Editor.',
    };
  }
  if (error?.code === '23505') {
    return { status: 409, message: 'A duplicate record already exists.' };
  }
  if (error?.code === '23514' || error?.code === '22P02') {
    return { status: 400, message: 'Invalid input format or value out of allowed range.' };
  }
  if (error?.code === '42501') {
    return { status: 403, message: 'Permission denied by Supabase Row Level Security.' };
  }
  return { status: 500, message: msg };
}

async function ensureProfileRow(
  supabase: SupabaseClient,
  user: SupabaseUser,
  overrides?: { displayName?: string; program?: string; monthlyAllowance?: number },
) {
  const { data: existing, error: selectErr } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  if (selectErr) {
    throw selectErr;
  }

  if (existing) {
    return mapProfileRow(existing as Record<string, unknown>);
  }

  const meta = (user.user_metadata || {}) as Record<string, unknown>;
  const emailPrefix = (user.email || '').split('@')[0]?.trim() || 'Student';
  const displayName = sanitizeText(
    overrides?.displayName ?? meta.display_name ?? emailPrefix,
    LIMITS.DISPLAY_NAME_MAX,
    'Student',
  );
  const program = sanitizeText(overrides?.program ?? meta.program ?? 'Student', LIMITS.PROGRAM_MAX, 'Student');
  const monthlyAllowance = sanitizeFiniteNumber(
    overrides?.monthlyAllowance ?? meta.monthly_allowance ?? 5000,
    5000,
    0,
    LIMITS.MAX_MONEY,
  );
  const email = sanitizeText(user.email || '', LIMITS.EMAIL_MAX, `${user.id}@student.local`);

  const { data: inserted, error: insertErr } = await supabase
    .from('profiles')
    .insert({
      id: user.id,
      display_name: displayName,
      email,
      program,
      monthly_allowance: monthlyAllowance,
      monthly_savings: 0,
      alerts_marked_read: false,
      seeded_demo: false,
    })
    .select('*')
    .single();

  if (insertErr) {
    if (insertErr.code === '23505') {
      const { data: refetched, error: refetchErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', user.id)
        .single();
      if (refetchErr) throw refetchErr;
      return mapProfileRow(refetched as Record<string, unknown>);
    }
    throw insertErr;
  }

  return mapProfileRow(inserted as Record<string, unknown>);
}

interface FinancialContextPayload {
  displayName?: string;
  currentMonthLabel?: string;
  monthlyAllowance?: number;
  totalBudgetLimit?: number;
  totalExpenses?: number;
  remainingBalance?: number;
  monthlySavings?: number;
  daysLeftInMonth?: number;
  categoryTotals?: Record<string, number>;
  budgets?: Array<{ name: string; category: string; limit: number; spent: number }>;
  goals?: Array<{ name: string; savedAmount: number; targetAmount: number; targetDate: string }>;
  recentExpenses?: Array<{ description: string; category: string; amount: number; date: string }>;
}

function buildContextSummary(ctx?: FinancialContextPayload): string {
  if (!ctx || typeof ctx !== 'object') return 'No financial snapshot provided.';
  const allowance = sanitizeFiniteNumber(ctx.monthlyAllowance, 0, 0, LIMITS.MAX_MONEY);
  const totalBudgetLimit = sanitizeFiniteNumber(ctx.totalBudgetLimit, 0, 0, LIMITS.MAX_MONEY);
  const spent = sanitizeFiniteNumber(ctx.totalExpenses, 0, 0, LIMITS.MAX_MONEY);
  const remaining = sanitizeFiniteNumber(ctx.remainingBalance, allowance - spent, -LIMITS.MAX_MONEY, LIMITS.MAX_MONEY);
  const savings = sanitizeFiniteNumber(ctx.monthlySavings, 0, 0, LIMITS.MAX_MONEY);
  const daysLeft = Math.max(1, Math.min(31, Math.round(sanitizeFiniteNumber(ctx.daysLeftInMonth, 1, 1, 31))));
  const monthLabel = sanitizeText(ctx.currentMonthLabel, 40, 'Current Month');
  const displayName = sanitizeText(ctx.displayName, LIMITS.DISPLAY_NAME_MAX, 'Student');

  const categoryTotalsText =
    ctx.categoryTotals && typeof ctx.categoryTotals === 'object'
      ? Object.entries(ctx.categoryTotals)
          .slice(0, 15)
          .map(([cat, amount]) => ({
            cleanCat: sanitizeText(cat, 40, 'Others'),
            cleanAmt: sanitizeFiniteNumber(amount, 0, 0, LIMITS.MAX_MONEY),
          }))
          .filter((item) => item.cleanAmt > 0)
          .sort((a, b) => b.cleanAmt - a.cleanAmt)
          .map((item) => {
            const pct = spent > 0 ? Math.round((item.cleanAmt / spent) * 100) : 0;
            return `- ${item.cleanCat}: ₹${item.cleanAmt} (${pct}% of monthly spend)`;
          })
          .join('\n')
      : '';

  const budgetsText = (Array.isArray(ctx.budgets) ? ctx.budgets.slice(0, 15) : [])
    .map((b) => {
      const bName = sanitizeText(b?.name, 60, 'Category');
      const bCat = sanitizeText(b?.category, 40, bName);
      const bSpent = sanitizeFiniteNumber(b?.spent, 0, 0, LIMITS.MAX_MONEY);
      const bLimit = sanitizeFiniteNumber(b?.limit, 0, 0, LIMITS.MAX_MONEY);
      const bRem = roundCurrency(bLimit - bSpent);
      const bPct = bLimit > 0 ? Math.round((bSpent / bLimit) * 100) : 0;
      return `- ${bName} (${bCat}): ₹${bSpent} spent / ₹${bLimit} limit (${bPct}% used, ₹${bRem} remaining)`;
    })
    .join('\n');

  const goalsList = Array.isArray(ctx.goals) ? ctx.goals.slice(0, 15) : [];
  const totalGoalSaved = goalsList.reduce(
    (sum, g) => sum + sanitizeFiniteNumber(g?.savedAmount, 0, 0, LIMITS.MAX_GOAL_MONEY),
    0,
  );
  const goalsText = goalsList
    .map((g) => {
      const gName = sanitizeText(g?.name, LIMITS.GOAL_NAME_MAX, 'Goal');
      const gSaved = sanitizeFiniteNumber(g?.savedAmount, 0, 0, LIMITS.MAX_GOAL_MONEY);
      const gTarget = sanitizeFiniteNumber(g?.targetAmount, 0, 0, LIMITS.MAX_GOAL_MONEY);
      const gRem = Math.max(0, roundCurrency(gTarget - gSaved));
      const gDate = sanitizeText(g?.targetDate, 16, 'N/A');
      return `- ${gName}: ₹${gSaved} saved of ₹${gTarget} (₹${gRem} remaining, target ${gDate})`;
    })
    .join('\n');

  const recentText = (Array.isArray(ctx.recentExpenses) ? ctx.recentExpenses.slice(0, 20) : [])
    .map((e) => {
      const eDate = sanitizeText(e?.date, 16, 'N/A');
      const eDesc = sanitizeText(e?.description, 160, 'Expense');
      const eCat = sanitizeText(e?.category, 40, 'Others');
      const eAmt = sanitizeFiniteNumber(e?.amount, 0, 0, LIMITS.MAX_MONEY);
      return `- ${eDate}: ${eDesc} (${eCat}) — ₹${eAmt}`;
    })
    .join('\n');

  return [
    `Student: ${displayName}`,
    `Active Month: ${monthLabel}`,
    `Monthly Allowance: ₹${allowance}`,
    totalBudgetLimit > 0
      ? `Configured Monthly Budget Limit: ₹${totalBudgetLimit} (₹${roundCurrency(totalBudgetLimit - spent)} remaining)`
      : 'Configured Monthly Budget Limit: Not set yet',
    `Total Spent This Month: ₹${spent}`,
    `Remaining Allowance Balance: ₹${remaining} (${daysLeft} days left in month, ₹${Math.max(0, Math.round(remaining / Math.max(1, daysLeft)))}/day safe spend)`,
    `Monthly Savings Logged: ₹${savings}${totalGoalSaved > 0 ? ` (Total saved across goals: ₹${roundCurrency(totalGoalSaved)})` : ''}`,
    categoryTotalsText ? `Category-wise Spending This Month:\n${categoryTotalsText}` : '',
    budgetsText ? `Category Budgets:\n${budgetsText}` : '',
    goalsText ? `Savings Goals:\n${goalsText}` : '',
    recentText ? `Recent Transactions:\n${recentText}` : 'Recent Transactions: None logged yet.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export function mountApiRoutes(app: Express): void {
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Guard against platforms like Vercel Serverless that pre-parse req.body before Express runs
  const jsonParser = express.json({ limit: '100kb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.body !== undefined && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
      next();
      return;
    }
    jsonParser(req, res, next);
  });

  const safeAsync =
    (handler: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
    (req: Request, res: Response, next: NextFunction) => {
      Promise.resolve(handler(req, res, next)).catch(next);
    };

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      aiConfigured: Boolean(getConfiguredApiKey()),
      supabaseConfigured: Boolean(getSupabaseConfig()),
      model: MODEL_NAME,
    });
  });

  // ===========================================================================
  // Supabase Auth Endpoints (Email & Password only)
  // ===========================================================================

  app.post(
    '/api/auth/signup',
    safeAsync(async (req: Request, res: Response) => {
      const cfg = requireSupabaseConfigured(res);
      if (!cfg) return;

      const body = (req.body || {}) as Record<string, unknown>;
      const fullName = sanitizeText(body.fullName, LIMITS.DISPLAY_NAME_MAX);
      const email = sanitizeText(body.email, LIMITS.EMAIL_MAX).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';
      const program = sanitizeText(body.program, LIMITS.PROGRAM_MAX, 'Student');
      const monthlyAllowance = sanitizeFiniteNumber(body.monthlyAllowance, 5000, 0, LIMITS.MAX_MONEY);

      if (!fullName) {
        res.status(400).json({ error: 'Please enter your full name.' });
        return;
      }
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters long.' });
        return;
      }

      const anonClient = createAnonSupabaseClient(cfg);
      const adminClient = createAdminSupabaseClient(cfg);

      try {
        let handledByAdmin = false;
        if (adminClient) {
          const { error: createErr } = await adminClient.auth.admin.createUser({
            email,
            password,
            email_confirm: true,
            user_metadata: {
              display_name: fullName,
              program,
              monthly_allowance: monthlyAllowance,
            },
          });
          if (!createErr) {
            handledByAdmin = true;
            const { data: loginData, error: loginErr } = await anonClient.auth.signInWithPassword({
              email,
              password,
            });
            if (loginErr || !loginData.session || !loginData.user) {
              res.status(400).json({
                error: loginErr?.message || 'Account created, but sign-in failed. Please try signing in.',
              });
              return;
            }
            const userClient = createUserSupabaseClient(cfg, loginData.session.access_token);
            const profile = await ensureProfileRow(userClient, loginData.user, {
              displayName: fullName,
              program,
              monthlyAllowance,
            });
            res.status(201).json({
              user: {
                uid: loginData.user.id,
                email: loginData.user.email || email,
                displayName: profile.displayName,
              },
              session: {
                accessToken: loginData.session.access_token,
                refreshToken: loginData.session.refresh_token,
              },
              profile,
            });
            return;
          }

          const adminErrMsg = createErr.message || String(createErr) || 'Unable to create account.';
          if (!/user not allowed|not_admin|invalid api key/i.test(adminErrMsg)) {
            res.status(400).json({ error: adminErrMsg });
            return;
          }
          console.warn(`Admin createUser skipped (${adminErrMsg}); falling back to anon signUp.`);
        }

        if (!handledByAdmin) {
          const { data, error } = await anonClient.auth.signUp({
            email,
            password,
            options: {
              data: {
                display_name: fullName,
                program,
                monthly_allowance: monthlyAllowance,
              },
            },
          });

          if (error) {
            res.status(400).json({ error: error.message || 'Unable to create account in Supabase.' });
            return;
          }

          if (!data.session || !data.user) {
            res.status(201).json({
              requiresConfirmation: true,
              message: `Account created! Please check ${email} to confirm your email address, then sign in.`,
            });
            return;
          }

          const userClient = createUserSupabaseClient(cfg, data.session.access_token);
          const profile = await ensureProfileRow(userClient, data.user, {
            displayName: fullName,
            program,
            monthlyAllowance,
          });

          res.status(201).json({
            user: {
              uid: data.user.id,
              email: data.user.email || email,
              displayName: profile.displayName,
            },
            session: {
              accessToken: data.session.access_token,
              refreshToken: data.session.refresh_token,
            },
            profile,
          });
        }
      } catch (err) {
        const mapped = mapSupabaseDbError(err as { code?: string; message?: string });
        res.status(mapped.status).json({ error: mapped.message });
      }
    }),
  );

  app.post(
    '/api/auth/login',
    safeAsync(async (req: Request, res: Response) => {
      const cfg = requireSupabaseConfigured(res);
      if (!cfg) return;

      const body = (req.body || {}) as Record<string, unknown>;
      const email = sanitizeText(body.email, LIMITS.EMAIL_MAX).toLowerCase();
      const password = typeof body.password === 'string' ? body.password : '';

      if (!email || !password) {
        res.status(400).json({ error: 'Please enter both your email address and password.' });
        return;
      }

      try {
        const anonClient = createAnonSupabaseClient(cfg);
        const { data, error } = await anonClient.auth.signInWithPassword({ email, password });

        if (error || !data.session || !data.user) {
          res.status(401).json({ error: error?.message || 'Invalid login credentials' });
          return;
        }

        const userClient = createUserSupabaseClient(cfg, data.session.access_token);
        const profile = await ensureProfileRow(userClient, data.user);

        res.json({
          user: {
            uid: data.user.id,
            email: data.user.email || email,
            displayName: profile.displayName,
          },
          session: {
            accessToken: data.session.access_token,
            refreshToken: data.session.refresh_token,
          },
          profile,
        });
      } catch (err) {
        const mapped = mapSupabaseDbError(err as { code?: string; message?: string });
        res.status(mapped.status).json({ error: mapped.message });
      }
    }),
  );

  app.post(
    '/api/auth/refresh',
    safeAsync(async (req: Request, res: Response) => {
      const cfg = requireSupabaseConfigured(res);
      if (!cfg) return;

      const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken.trim() : '';
      if (!refreshToken) {
        res.status(400).json({ error: 'Refresh token is required.' });
        return;
      }

      try {
        const anonClient = createAnonSupabaseClient(cfg);
        const { data, error } = await anonClient.auth.refreshSession({ refresh_token: refreshToken });
        if (error || !data.session || !data.user) {
          res.status(401).json({ error: 'Session refresh failed. Please sign in again.' });
          return;
        }

        res.json({
          accessToken: data.session.access_token,
          refreshToken: data.session.refresh_token,
          user: {
            uid: data.user.id,
            email: data.user.email || '',
          },
        });
      } catch (err) {
        const mapped = mapSupabaseDbError(err as { code?: string; message?: string });
        res.status(mapped.status).json({ error: mapped.message });
      }
    }),
  );

  app.post(
    '/api/auth/reset-password',
    safeAsync(async (req: Request, res: Response) => {
      const cfg = requireSupabaseConfigured(res);
      if (!cfg) return;

      const email = sanitizeText(req.body?.email, LIMITS.EMAIL_MAX).toLowerCase();
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        res.status(400).json({ error: 'Please enter a valid email address.' });
        return;
      }

      try {
        const anonClient = createAnonSupabaseClient(cfg);
        const { error } = await anonClient.auth.resetPasswordForEmail(email);
        if (error) {
          res.status(400).json({ error: error.message || 'Unable to send password reset email.' });
          return;
        }

        res.json({ ok: true });
      } catch (err) {
        const mapped = mapSupabaseDbError(err as { code?: string; message?: string });
        res.status(mapped.status).json({ error: mapped.message });
      }
    }),
  );

  app.post('/api/auth/logout', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // ===========================================================================
  // Protected Supabase Data Routes (Owner-only via RLS + explicit user_id)
  // ===========================================================================

  app.get(
    '/api/workspace',
    requireSupabaseAuth,
    safeAsync(async (_req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const supabaseUser = res.locals.supabaseUser as SupabaseUser;

      try {
        const profile = await ensureProfileRow(supabase, supabaseUser);

        const [expensesRes, budgetsRes, goalsRes, chatRes] = await Promise.all([
          supabase
            .from('expenses')
            .select('*')
            .eq('user_id', uid)
            .order('date', { ascending: false })
            .order('created_at', { ascending: false })
            .limit(200),
          supabase
            .from('budgets')
            .select('*')
            .eq('user_id', uid)
            .order('year', { ascending: false })
            .order('month', { ascending: false })
            .limit(60),
          supabase
            .from('goals')
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: true })
            .limit(30),
          supabase
            .from('chat_messages')
            .select('*')
            .eq('user_id', uid)
            .order('created_at', { ascending: true })
            .limit(50),
        ]);

        const firstErr = expensesRes.error || budgetsRes.error || goalsRes.error || chatRes.error;
        if (firstErr) {
          const mapped = mapSupabaseDbError(firstErr);
          res.status(mapped.status).json({ error: mapped.message });
          return;
        }

        res.json({
          profile,
          expenses: (expensesRes.data || []).map((r) => mapExpenseRow(r as Record<string, unknown>)),
          monthlyBudgets: (budgetsRes.data || []).map((r) => mapBudgetRow(r as Record<string, unknown>)),
          goals: (goalsRes.data || []).map((r) => mapGoalRow(r as Record<string, unknown>)),
          messages: (chatRes.data || []).map((r) => mapChatRow(r as Record<string, unknown>)),
        });
      } catch (err) {
        const mapped = mapSupabaseDbError(err as { code?: string; message?: string });
        res.status(mapped.status).json({ error: mapped.message });
      }
    }),
  );

  app.patch(
    '/api/profile',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const body = (req.body || {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};

      if (body.displayName !== undefined) {
        const displayName = sanitizeText(body.displayName, LIMITS.DISPLAY_NAME_MAX);
        if (!displayName) {
          res.status(400).json({ error: 'Full name is required.' });
          return;
        }
        patch.display_name = displayName;
      }

      if (body.program !== undefined) {
        const program = sanitizeText(body.program, LIMITS.PROGRAM_MAX);
        if (!program) {
          res.status(400).json({ error: 'Degree & Semester is required.' });
          return;
        }
        patch.program = program;
      }

      if (body.monthlyAllowance !== undefined) {
        const allowance = roundCurrency(Number(body.monthlyAllowance));
        if (!Number.isFinite(allowance) || allowance < 0 || allowance > LIMITS.MAX_MONEY) {
          res.status(400).json({ error: 'Monthly allowance must be between ₹0 and ₹1,00,00,000.' });
          return;
        }
        patch.monthly_allowance = allowance;
      }

      if (body.monthlySavings !== undefined) {
        const savings = roundCurrency(Number(body.monthlySavings));
        if (!Number.isFinite(savings) || savings < 0 || savings > LIMITS.MAX_MONEY) {
          res.status(400).json({ error: 'Monthly savings must be between ₹0 and ₹1,00,00,000.' });
          return;
        }
        patch.monthly_savings = savings;
      }

      if (body.alertsMarkedRead !== undefined) {
        patch.alerts_marked_read = Boolean(body.alertsMarkedRead);
      }

      if (Object.keys(patch).length === 0) {
        res.status(400).json({ error: 'No valid profile fields provided.' });
        return;
      }

      const { data, error } = await supabase
        .from('profiles')
        .update(patch)
        .eq('id', uid)
        .select('*')
        .single();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({ profile: mapProfileRow(data as Record<string, unknown>) });
    }),
  );

  app.post(
    '/api/expenses',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const body = (req.body || {}) as Record<string, unknown>;

      const title = sanitizeText(body.title, LIMITS.EXPENSE_TITLE_MAX);
      const description = sanitizeText(body.description, LIMITS.EXPENSE_DESC_MAX);
      const amount = roundCurrency(Number(body.amount));
      const category = String(body.category || '') as ExpenseCategory;
      const paymentMethod = String(body.paymentMethod || '') as PaymentMethod;
      const date = body.date;

      if (!title) {
        res.status(400).json({ error: 'Expense title is required.' });
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Amount must be between ₹0.01 and ₹1,00,00,000.' });
        return;
      }
      if (!EXPENSE_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'Please choose a valid expense category.' });
        return;
      }
      if (!isValidIsoDate(date)) {
        res.status(400).json({ error: 'Please enter a valid expense date.' });
        return;
      }
      if (!PAYMENT_METHODS.includes(paymentMethod)) {
        res.status(400).json({ error: 'Please choose a valid payment method.' });
        return;
      }

      const id = generateId('exp');
      const { data, error } = await supabase
        .from('expenses')
        .insert({
          id,
          user_id: uid,
          title,
          description,
          category,
          amount,
          date,
          payment_method: paymentMethod,
        })
        .select('*')
        .single();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      await supabase.from('profiles').update({ alerts_marked_read: false }).eq('id', uid);

      res.status(201).json({ expense: mapExpenseRow(data as Record<string, unknown>) });
    }),
  );

  app.put(
    '/api/expenses/:id',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 80);
      const body = (req.body || {}) as Record<string, unknown>;

      const title = sanitizeText(body.title, LIMITS.EXPENSE_TITLE_MAX);
      const description = sanitizeText(body.description, LIMITS.EXPENSE_DESC_MAX);
      const amount = roundCurrency(Number(body.amount));
      const category = String(body.category || '') as ExpenseCategory;
      const paymentMethod = String(body.paymentMethod || '') as PaymentMethod;
      const date = body.date;

      if (!id) {
        res.status(400).json({ error: 'Expense ID is required.' });
        return;
      }
      if (!title) {
        res.status(400).json({ error: 'Expense title is required.' });
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Amount must be between ₹0.01 and ₹1,00,00,000.' });
        return;
      }
      if (!EXPENSE_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'Please choose a valid expense category.' });
        return;
      }
      if (!isValidIsoDate(date)) {
        res.status(400).json({ error: 'Please enter a valid expense date.' });
        return;
      }
      if (!PAYMENT_METHODS.includes(paymentMethod)) {
        res.status(400).json({ error: 'Please choose a valid payment method.' });
        return;
      }

      const { data, error } = await supabase
        .from('expenses')
        .update({
          title,
          description,
          category,
          amount,
          date,
          payment_method: paymentMethod,
        })
        .eq('id', id)
        .eq('user_id', uid)
        .select('*')
        .maybeSingle();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      if (!data) {
        res.status(404).json({ error: 'Expense not found.' });
        return;
      }

      await supabase.from('profiles').update({ alerts_marked_read: false }).eq('id', uid);

      res.json({ expense: mapExpenseRow(data as Record<string, unknown>) });
    }),
  );

  app.delete(
    '/api/expenses/:id',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 80);

      if (!id) {
        res.status(400).json({ error: 'Expense ID is required.' });
        return;
      }

      const { error } = await supabase.from('expenses').delete().eq('id', id).eq('user_id', uid);
      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/budgets',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const body = (req.body || {}) as Record<string, unknown>;

      const month = Number(body.month);
      const year = Number(body.year);
      const totalBudget = roundCurrency(Number(body.totalBudget));
      const categoryBudgets = normalizeCategoryBudgets(body.categoryBudgets);

      if (!Number.isInteger(month) || month < 1 || month > 12) {
        res.status(400).json({ error: 'Please choose a valid month (January–December).' });
        return;
      }
      if (!Number.isInteger(year) || year < 2000 || year > 2100) {
        res.status(400).json({ error: 'Please choose a valid year between 2000 and 2100.' });
        return;
      }
      if (!Number.isFinite(totalBudget) || totalBudget <= 0 || totalBudget > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Total monthly budget must be between ₹1 and ₹1,00,00,000.' });
        return;
      }

      const allocated = roundCurrency(
        EXPENSE_CATEGORIES.reduce((sum, cat) => sum + (categoryBudgets[cat] || 0), 0),
      );
      if (allocated <= 0) {
        res.status(400).json({ error: 'Please allocate at least ₹1 across your categories before saving.' });
        return;
      }
      if (allocated > totalBudget) {
        res.status(400).json({ error: 'Category allocations exceed your total monthly budget.' });
        return;
      }

      const id = `${year}-${String(month).padStart(2, '0')}`;
      const { data: existing, error: checkErr } = await supabase
        .from('budgets')
        .select('id')
        .eq('user_id', uid)
        .eq('id', id)
        .maybeSingle();

      if (checkErr) {
        const mapped = mapSupabaseDbError(checkErr);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      if (existing) {
        res.status(409).json({
          error: `A budget for ${id} already exists. Edit the existing budget instead of creating a duplicate.`,
        });
        return;
      }

      const { data, error } = await supabase
        .from('budgets')
        .insert({
          id,
          user_id: uid,
          month,
          year,
          total_budget: totalBudget,
          category_budgets: categoryBudgets,
        })
        .select('*')
        .single();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      await supabase.from('profiles').update({ alerts_marked_read: false }).eq('id', uid);

      res.status(201).json({ budget: mapBudgetRow(data as Record<string, unknown>) });
    }),
  );

  app.put(
    '/api/budgets/:id',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 16);
      const body = (req.body || {}) as Record<string, unknown>;

      if (!/^\d{4}-\d{2}$/.test(id)) {
        res.status(400).json({ error: 'Invalid budget ID format.' });
        return;
      }

      const totalBudget = roundCurrency(Number(body.totalBudget));
      const categoryBudgets = normalizeCategoryBudgets(body.categoryBudgets);

      if (!Number.isFinite(totalBudget) || totalBudget <= 0 || totalBudget > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Total monthly budget must be between ₹1 and ₹1,00,00,000.' });
        return;
      }

      const allocated = roundCurrency(
        EXPENSE_CATEGORIES.reduce((sum, cat) => sum + (categoryBudgets[cat] || 0), 0),
      );
      if (allocated <= 0) {
        res.status(400).json({ error: 'Please allocate at least ₹1 across your categories before saving.' });
        return;
      }
      if (allocated > totalBudget) {
        res.status(400).json({ error: 'Category allocations exceed your total monthly budget.' });
        return;
      }

      const { data, error } = await supabase
        .from('budgets')
        .update({
          total_budget: totalBudget,
          category_budgets: categoryBudgets,
        })
        .eq('id', id)
        .eq('user_id', uid)
        .select('*')
        .maybeSingle();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      if (!data) {
        res.status(404).json({ error: 'Monthly budget record could not be found.' });
        return;
      }

      await supabase.from('profiles').update({ alerts_marked_read: false }).eq('id', uid);

      res.json({ budget: mapBudgetRow(data as Record<string, unknown>) });
    }),
  );

  app.patch(
    '/api/budgets/:id/category',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 16);
      const body = (req.body || {}) as Record<string, unknown>;

      if (!/^\d{4}-\d{2}$/.test(id)) {
        res.status(400).json({ error: 'Invalid budget ID format.' });
        return;
      }

      const category = String(body.category || '') as ExpenseCategory;
      const limitAmount = roundCurrency(Number(body.limit));
      const autoIncreaseTotal = Boolean(body.autoIncreaseTotal);

      if (!EXPENSE_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'Invalid expense category.' });
        return;
      }
      if (!Number.isFinite(limitAmount) || limitAmount < 0 || limitAmount > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: `${category} budget must be between ₹0 and ₹1,00,00,000.` });
        return;
      }

      const { data: existing, error: getErr } = await supabase
        .from('budgets')
        .select('*')
        .eq('id', id)
        .eq('user_id', uid)
        .maybeSingle();

      if (getErr) {
        const mapped = mapSupabaseDbError(getErr);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      if (!existing) {
        res.status(404).json({ error: 'Monthly budget record could not be found.' });
        return;
      }

      const live = mapBudgetRow(existing as Record<string, unknown>);
      const nextCategories = {
        ...live.categoryBudgets,
        [category]: limitAmount,
      };
      const nextAllocated = roundCurrency(
        EXPENSE_CATEGORIES.reduce((sum, cat) => sum + (nextCategories[cat] || 0), 0),
      );
      const nextTotal =
        autoIncreaseTotal && nextAllocated > live.totalBudget ? nextAllocated : live.totalBudget;

      if (nextAllocated <= 0) {
        res.status(400).json({ error: 'At least ₹1 must remain allocated across categories.' });
        return;
      }
      if (nextAllocated > nextTotal) {
        res.status(400).json({ error: 'Category allocations exceed your total monthly budget.' });
        return;
      }

      const { data: updated, error: updateErr } = await supabase
        .from('budgets')
        .update({
          total_budget: nextTotal,
          category_budgets: nextCategories,
        })
        .eq('id', id)
        .eq('user_id', uid)
        .select('*')
        .single();

      if (updateErr) {
        const mapped = mapSupabaseDbError(updateErr);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      await supabase.from('profiles').update({ alerts_marked_read: false }).eq('id', uid);

      res.json({ budget: mapBudgetRow(updated as Record<string, unknown>) });
    }),
  );

  app.delete(
    '/api/budgets/:id',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 16);

      if (!/^\d{4}-\d{2}$/.test(id)) {
        res.status(400).json({ error: 'Invalid budget ID format.' });
        return;
      }

      const { error } = await supabase.from('budgets').delete().eq('id', id).eq('user_id', uid);
      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/goals',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const body = (req.body || {}) as Record<string, unknown>;

      const name = sanitizeText(body.name, LIMITS.GOAL_NAME_MAX);
      const targetAmount = roundCurrency(Number(body.targetAmount));
      const savedAmount = roundCurrency(Number(body.savedAmount ?? 0));
      const targetDate = body.targetDate;
      const icon = sanitizeText(body.icon, LIMITS.ICON_MAX, 'savings');

      if (!name) {
        res.status(400).json({ error: 'Goal name is required.' });
        return;
      }
      if (!Number.isFinite(targetAmount) || targetAmount <= 0 || targetAmount > LIMITS.MAX_GOAL_MONEY) {
        res.status(400).json({ error: 'Target amount must be between ₹1 and ₹10,00,00,000.' });
        return;
      }
      if (!Number.isFinite(savedAmount) || savedAmount < 0 || savedAmount > LIMITS.MAX_GOAL_MONEY) {
        res.status(400).json({ error: 'Already saved amount must be ₹0 or greater.' });
        return;
      }
      if (!isValidIsoDate(targetDate)) {
        res.status(400).json({ error: 'Please choose a valid target date.' });
        return;
      }

      const id = generateId('goal');
      const { data, error } = await supabase
        .from('goals')
        .insert({
          id,
          user_id: uid,
          name,
          target_amount: targetAmount,
          saved_amount: savedAmount,
          target_date: targetDate,
          icon,
        })
        .select('*')
        .single();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.status(201).json({ goal: mapGoalRow(data as Record<string, unknown>) });
    }),
  );

  app.post(
    '/api/goals/:id/contribute',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 80);
      const amount = roundCurrency(Number(req.body?.amount));

      if (!id) {
        res.status(400).json({ error: 'Goal ID is required.' });
        return;
      }
      if (!Number.isFinite(amount) || amount <= 0 || amount > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Contribution amount must be between ₹1 and ₹1,00,00,000.' });
        return;
      }

      const [{ data: goalRow, error: goalErr }, { data: profileRow, error: profileErr }] = await Promise.all([
        supabase.from('goals').select('*').eq('id', id).eq('user_id', uid).maybeSingle(),
        supabase.from('profiles').select('*').eq('id', uid).maybeSingle(),
      ]);

      if (goalErr || profileErr) {
        const mapped = mapSupabaseDbError(goalErr || profileErr);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }
      if (!goalRow) {
        res.status(404).json({ error: 'Savings goal could not be found.' });
        return;
      }

      const nextSaved = roundCurrency(Math.min(LIMITS.MAX_GOAL_MONEY, Number(goalRow.saved_amount || 0) + amount));
      const currentMonthlySavings = profileRow ? Number(profileRow.monthly_savings || 0) : 0;
      const nextMonthlySavings = roundCurrency(Math.min(LIMITS.MAX_MONEY, currentMonthlySavings + amount));

      const [{ data: updatedGoal, error: updGoalErr }, { data: updatedProfile, error: updProfileErr }] =
        await Promise.all([
          supabase
            .from('goals')
            .update({ saved_amount: nextSaved })
            .eq('id', id)
            .eq('user_id', uid)
            .select('*')
            .single(),
          supabase
            .from('profiles')
            .update({ monthly_savings: nextMonthlySavings })
            .eq('id', uid)
            .select('*')
            .single(),
        ]);

      if (updGoalErr || updProfileErr) {
        const mapped = mapSupabaseDbError(updGoalErr || updProfileErr);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({
        goal: mapGoalRow(updatedGoal as Record<string, unknown>),
        profile: mapProfileRow(updatedProfile as Record<string, unknown>),
      });
    }),
  );

  app.delete(
    '/api/goals/:id',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const id = sanitizeText(req.params.id, 80);

      if (!id) {
        res.status(400).json({ error: 'Goal ID is required.' });
        return;
      }

      const { error } = await supabase.from('goals').delete().eq('id', id).eq('user_id', uid);
      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/chat',
    requireSupabaseAuth,
    safeAsync(async (req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;
      const role = req.body?.role === 'user' ? 'user' : 'assistant';
      const content = sanitizeText(req.body?.content, LIMITS.CHAT_CONTENT_MAX);

      if (!content) {
        res.status(400).json({ error: 'Message content is required.' });
        return;
      }

      const id = generateId('msg');
      const { data, error } = await supabase
        .from('chat_messages')
        .insert({
          id,
          user_id: uid,
          role,
          content,
        })
        .select('*')
        .single();

      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.status(201).json({ message: mapChatRow(data as Record<string, unknown>) });
    }),
  );

  app.delete(
    '/api/chat',
    requireSupabaseAuth,
    safeAsync(async (_req: Request, res: Response) => {
      const uid = String(res.locals.uid);
      const supabase = res.locals.supabase as SupabaseClient;

      const { error } = await supabase.from('chat_messages').delete().eq('user_id', uid);
      if (error) {
        const mapped = mapSupabaseDbError(error);
        res.status(mapped.status).json({ error: mapped.message });
        return;
      }

      res.json({ ok: true });
    }),
  );

  // ===========================================================================
  // Gemini AI Endpoints (Authenticated via Supabase + Rate Limited)
  // ===========================================================================
  app.use('/api/ai', requireSupabaseAuth, enforceAiRateLimit);

  // 1. AI Financial Assistant Chat
  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    try {
      const { message, history, context } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; content: string }>;
        context?: FinancialContextPayload;
      };

      const trimmedMessage = sanitizeText(message, 1500);
      if (!trimmedMessage) {
        res.status(400).json({ error: 'Please provide a valid question.' });
        return;
      }

      const ai = getAiClient();
      const contextSummary = buildContextSummary(context);

      const historyText = (Array.isArray(history) ? history.slice(-8) : [])
        .map(
          (m) =>
            `${m?.role === 'user' ? 'Student' : 'MoneyMate AI'}: ${sanitizeText(m?.content, 600)}`,
        )
        .filter((line) => !line.endsWith(': '))
        .join('\n');

      const prompt = [
        'Current Student Financial Snapshot:',
        contextSummary,
        historyText ? `\nRecent Conversation:\n${historyText}` : '',
        `\nStudent Question: ${trimmedMessage}`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await generateContentWithRetry(ai, {
        model: MODEL_NAME,
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are MoneyMate AI, a warm, practical, and numerically precise personal finance assistant for Indian college students. Always use Indian Rupees (₹) formatted with commas (e.g., ₹1,200). Base every number strictly on the provided financial snapshot. Keep responses concise (2-4 short paragraphs or a crisp bulleted breakdown), actionable, and encouraging. Never invent transactions not in the snapshot.',
        },
      });

      const reply = extractReplyText(response);
      if (!reply) {
        res.status(502).json({ error: 'Received an empty response from Gemini AI.' });
        return;
      }

      res.json({ reply });
    } catch (err) {
      const formatted = formatErrorMessage(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Dashboard AI Financial Insights
  app.post('/api/ai/insights', async (req: Request, res: Response) => {
    try {
      const { context } = req.body as { context?: FinancialContextPayload };
      const ai = getAiClient();
      const contextSummary = buildContextSummary(context);

      const response = await generateContentWithRetry(ai, {
        model: MODEL_NAME,
        contents: `Analyze this student's current financial snapshot and return 1 concise spending pattern observation and 1 concrete actionable rupee-saving tip:\n\n${contextSummary}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are MoneyMate AI. Return crisp, grounded financial insights in Indian Rupees (₹). Each field must be 1-2 short sentences (under 180 characters each).',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              spendingPattern: {
                type: Type.STRING,
                description: 'One concise observation about the student spending pattern with exact ₹ figures.',
              },
              actionableTip: {
                type: Type.STRING,
                description: 'One practical campus-friendly saving tip with estimated ₹ impact.',
              },
            },
            required: ['spendingPattern', 'actionableTip'],
          },
        },
      });

      let parsed: Record<string, unknown>;
      try {
        parsed = parseJsonResponse(response);
      } catch {
        res.status(502).json({ error: 'Received an unexpected response format from Gemini AI. Please try again.' });
        return;
      }

      res.json({
        spendingPattern: sanitizeText(parsed.spendingPattern, 320),
        actionableTip: sanitizeText(parsed.actionableTip, 320),
      });
    } catch (err) {
      const formatted = formatErrorMessage(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Smart Purchase Advisor AI Recommendation
  app.post('/api/ai/purchase-advice', async (req: Request, res: Response) => {
    try {
      const { productName, price, category, context } = req.body as {
        productName?: string;
        price?: number;
        category?: string;
        context?: FinancialContextPayload;
      };

      const cleanName = sanitizeText(productName, 100);
      const numericPrice = Number(price);
      const cleanCategory = sanitizeText(category, 40, 'Shopping');

      if (!cleanName || !Number.isFinite(numericPrice) || numericPrice <= 0 || numericPrice > LIMITS.MAX_MONEY) {
        res.status(400).json({ error: 'Provide a valid product name and positive price.' });
        return;
      }

      const ai = getAiClient();
      const contextSummary = buildContextSummary(context);

      const response = await generateContentWithRetry(ai, {
        model: MODEL_NAME,
        contents: [
          'Student Financial Snapshot:',
          contextSummary,
          `\nProposed Purchase: "${cleanName}" priced at ₹${numericPrice} in category "${cleanCategory}".`,
          'Evaluate affordability using these thresholds on remaining balance: <= 25% is "Affordable", 26%-75% is "Consider Waiting", > 75% or negative balance is "Not Recommended". Provide concise, specific student-focused reasoning.',
        ].join('\n'),
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          systemInstruction:
            'You are MoneyMate AI Smart Purchase Advisor for Indian college students. Return strictly valid JSON with realistic ₹ calculations based on the snapshot.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: {
                type: Type.STRING,
                description: 'Exactly one of: Affordable, Consider Waiting, Not Recommended',
              },
              title: {
                type: Type.STRING,
                description: 'Short verdict headline naming the product.',
              },
              explanation: {
                type: Type.STRING,
                description: '2 concise sentences explaining daily cash impact and smart next step.',
              },
              budgetImpact: {
                type: Type.STRING,
                description: '1 sentence describing impact on total monthly budget and category cap.',
              },
              savingsImpact: {
                type: Type.STRING,
                description: '1 sentence describing impact on monthly savings or active savings goals.',
              },
            },
            required: ['verdict', 'title', 'explanation', 'budgetImpact', 'savingsImpact'],
          },
        },
      });

      let parsed: Record<string, unknown>;
      try {
        parsed = parseJsonResponse(response);
      } catch {
        res.status(502).json({ error: 'Received an unexpected response format from Gemini AI. Please try again.' });
        return;
      }

      res.json({
        verdict: sanitizeText(parsed.verdict, 40),
        title: sanitizeText(parsed.title, 180),
        explanation: sanitizeText(parsed.explanation, 500),
        budgetImpact: sanitizeText(parsed.budgetImpact, 300),
        savingsImpact: sanitizeText(parsed.savingsImpact, 300),
      });
    } catch (err) {
      const formatted = formatErrorMessage(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // Ensure unmatched /api/* routes return JSON 404 instead of SPA HTML
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Ensure any Express/middleware error on /api/* returns JSON rather than HTML
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status = extractErrorStatus(err);
    const message =
      err instanceof Error && err.message.trim() ? err.message.trim() : 'Unexpected server error.';
    res.status(status && status >= 400 && status < 600 ? status : 500).json({ error: message });
  });
}

export function createApiApp(): Express {
  const app = express();
  mountApiRoutes(app);
  return app;
}
