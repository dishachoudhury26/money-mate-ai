import 'dotenv/config';
import crypto from 'crypto';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  Type,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-3.8-flash';
const FALLBACK_MODEL_NAME = 'gemini-3.5-flash-lite';

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfigRaw = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
};
const FIREBASE_PROJECT_ID = firebaseConfigRaw.projectId;
const FIREBASE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  const now = Date.now();
  if (!forceRefresh && Object.keys(cachedCerts).length > 0 && now < certsExpiresAt) {
    return cachedCerts;
  }
  const resp = await fetch(FIREBASE_CERTS_URL);
  if (!resp.ok) {
    throw new Error('Failed to fetch Firebase public certificates.');
  }
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = now + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

function decodeBase64UrlJson(segment: string): Record<string, unknown> {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new Error('Malformed token segment');
  }
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLen);
  const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Malformed token payload');
  }
  return parsed as Record<string, unknown>;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email?: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed token');
  }
  const [headerB64, payloadB64, signatureB64] = parts;
  const header = decodeBase64UrlJson(headerB64);
  const payload = decodeBase64UrlJson(payloadB64);

  if (header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Invalid token header');
  }

  let certs = await getFirebasePublicCerts(false);
  let cert = certs[header.kid];
  if (!cert) {
    certs = await getFirebasePublicCerts(true);
    cert = certs[header.kid];
  }
  if (!cert) {
    throw new Error('Unknown signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const sigNormalized = signatureB64.replace(/-/g, '+').replace(/_/g, '/');
  const sigPad = (4 - (sigNormalized.length % 4)) % 4;
  const sigBuffer = Buffer.from(sigNormalized + '='.repeat(sigPad), 'base64');

  if (!verifier.verify(cert, sigBuffer)) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  const provider = (payload.firebase as { sign_in_provider?: string } | undefined)?.sign_in_provider;

  if (
    payload.aud !== FIREBASE_PROJECT_ID ||
    payload.iss !== expectedIssuer ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    payload.sub.length > 128 ||
    typeof payload.exp !== 'number' ||
    payload.exp <= nowSec ||
    typeof payload.iat !== 'number' ||
    payload.iat > nowSec + 300 ||
    typeof payload.auth_time !== 'number' ||
    payload.auth_time > nowSec + 300 ||
    (provider !== 'password' && provider !== 'google.com')
  ) {
    throw new Error('Invalid token claims');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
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
  // Prune stale buckets occasionally to bound memory
  if (aiRateBuckets.size > 500) {
    for (const [key, timestamps] of aiRateBuckets.entries()) {
      if (timestamps.every((ts) => ts <= cutoff)) {
        aiRateBuckets.delete(key);
      }
    }
  }
  next();
}

async function requireFirebaseAuth(req: Request, res: Response, next: NextFunction) {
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
    const verified = await verifyFirebaseIdToken(token);
    res.locals.uid = verified.uid;
    next();
  } catch {
    res.status(401).json({ error: 'Your session has expired or is invalid. Please sign in again.' });
  }
}

function getConfiguredApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return raw;
}

function getAiClient(): GoogleGenAI {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured. Please check your API key in Settings > Secrets.');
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

const REQUEST_TIMEOUT_MS = 12_000;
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
          rawMsg.includes('timed out'));

      if (!shouldFallback) {
        throw firstErr;
      }

      if (isQuotaOrHighDemandError(firstErr)) {
        primaryCooldownUntil = Date.now() + PRIMARY_COOLDOWN_MS;
      }

      console.log(
        `MoneyMate AI routed request to ${FALLBACK_MODEL_NAME} because ${params.model} was temporarily busy.`,
      );
    }
  }

  return await callModelWithBackoff(
    ai,
    {
      ...params,
      model: FALLBACK_MODEL_NAME,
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
        'Unable to authenticate with Gemini AI. Please check that a valid GEMINI_API_KEY is configured in Settings > Secrets.',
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
        'Gemini AI quota or rate limit was reached. Please wait a moment and try again, or check your API key quota in Settings > Secrets.',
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
  // Remove ASCII control characters (except spaces) and cap length
  const cleaned = value.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeFiniteNumber(value: unknown, fallback = 0, min = -100000000, max = 100000000): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n * 100) / 100));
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
  const allowance = sanitizeFiniteNumber(ctx.monthlyAllowance, 0, 0, 10000000);
  const totalBudgetLimit = sanitizeFiniteNumber(ctx.totalBudgetLimit, 0, 0, 10000000);
  const spent = sanitizeFiniteNumber(ctx.totalExpenses, 0, 0, 10000000);
  const remaining = sanitizeFiniteNumber(ctx.remainingBalance, allowance - spent, -10000000, 10000000);
  const savings = sanitizeFiniteNumber(ctx.monthlySavings, 0, 0, 10000000);
  const daysLeft = Math.max(1, Math.min(31, Math.round(sanitizeFiniteNumber(ctx.daysLeftInMonth, 1, 1, 31))));
  const monthLabel = sanitizeText(ctx.currentMonthLabel, 40, 'Current Month');
  const displayName = sanitizeText(ctx.displayName, 80, 'Student');

  const categoryTotalsText =
    ctx.categoryTotals && typeof ctx.categoryTotals === 'object'
      ? Object.entries(ctx.categoryTotals)
          .slice(0, 15)
          .map(([cat, amount]) => {
            const cleanCat = sanitizeText(cat, 40, 'Others');
            const cleanAmt = sanitizeFiniteNumber(amount, 0, 0, 10000000);
            return { cleanCat, cleanAmt };
          })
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
      const bSpent = sanitizeFiniteNumber(b?.spent, 0, 0, 10000000);
      const bLimit = sanitizeFiniteNumber(b?.limit, 0, 0, 10000000);
      const bRem = Math.round((bLimit - bSpent) * 100) / 100;
      const bPct = bLimit > 0 ? Math.round((bSpent / bLimit) * 100) : 0;
      return `- ${bName} (${bCat}): ₹${bSpent} spent / ₹${bLimit} limit (${bPct}% used, ₹${bRem} remaining)`;
    })
    .join('\n');

  const goalsList = Array.isArray(ctx.goals) ? ctx.goals.slice(0, 15) : [];
  const totalGoalSaved = goalsList.reduce(
    (sum, g) => sum + sanitizeFiniteNumber(g?.savedAmount, 0, 0, 100000000),
    0,
  );
  const goalsText = goalsList
    .map((g) => {
      const gName = sanitizeText(g?.name, 80, 'Goal');
      const gSaved = sanitizeFiniteNumber(g?.savedAmount, 0, 0, 100000000);
      const gTarget = sanitizeFiniteNumber(g?.targetAmount, 0, 0, 100000000);
      const gRem = Math.max(0, Math.round((gTarget - gSaved) * 100) / 100);
      const gDate = sanitizeText(g?.targetDate, 16, 'N/A');
      return `- ${gName}: ₹${gSaved} saved of ₹${gTarget} (₹${gRem} remaining, target ${gDate})`;
    })
    .join('\n');

  const recentText = (Array.isArray(ctx.recentExpenses) ? ctx.recentExpenses.slice(0, 20) : [])
    .map((e) => {
      const eDate = sanitizeText(e?.date, 16, 'N/A');
      const eDesc = sanitizeText(e?.description, 160, 'Expense');
      const eCat = sanitizeText(e?.category, 40, 'Others');
      const eAmt = sanitizeFiniteNumber(e?.amount, 0, 0, 10000000);
      return `- ${eDate}: ${eDesc} (${eCat}) — ₹${eAmt}`;
    })
    .join('\n');

  return [
    `Student: ${displayName}`,
    `Active Month: ${monthLabel}`,
    `Monthly Allowance: ₹${allowance}`,
    totalBudgetLimit > 0
      ? `Configured Monthly Budget Limit: ₹${totalBudgetLimit} (₹${Math.round((totalBudgetLimit - spent) * 100) / 100} remaining)`
      : 'Configured Monthly Budget Limit: Not set yet',
    `Total Spent This Month: ₹${spent}`,
    `Remaining Allowance Balance: ₹${remaining} (${daysLeft} days left in month, ₹${Math.max(0, Math.round(remaining / Math.max(1, daysLeft)))}/day safe spend)`,
    `Monthly Savings Logged: ₹${savings}${totalGoalSaved > 0 ? ` (Total saved across goals: ₹${Math.round(totalGoalSaved * 100) / 100})` : ''}`,
    categoryTotalsText ? `Category-wise Spending This Month:\n${categoryTotalsText}` : '',
    budgetsText ? `Category Budgets:\n${budgetsText}` : '',
    goalsText ? `Savings Goals:\n${goalsText}` : '',
    recentText ? `Recent Transactions:\n${recentText}` : 'Recent Transactions: None logged yet.',
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      aiConfigured: Boolean(getConfiguredApiKey()),
      model: MODEL_NAME,
    });
  });

  // Require a verified Firebase ID token and per-UID rate limit for all AI endpoints
  app.use('/api/ai', requireFirebaseAuth, enforceAiRateLimit);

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

      if (!cleanName || !Number.isFinite(numericPrice) || numericPrice <= 0 || numericPrice > 10000000) {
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

  const distPath = path.resolve(__dirname, 'dist');
  const hasDistBuild = fs.existsSync(path.join(distPath, 'index.html'));
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && hasDistBuild);

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `MoneyMate AI server running on http://0.0.0.0:${PORT} (mode=${isProduction ? 'production' : 'development'}, aiConfigured=${Boolean(getConfiguredApiKey())})`,
    );
  });
}

startServer();
