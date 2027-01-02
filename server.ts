import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import {
  ALL_PORTAL_SENDERS_QUERY,
  buildDedupKey,
  canonicalizeLinkedInJobUrl,
  countNeedInputTags,
  detectTargetRegion,
  normalizeJobUrl,
  normalizePortal,
} from './src/lib/regionAndDedup.ts';
import {
  MODEL_DEEP,
  MODEL_FAST,
  MODEL_HELIUM,
  getPreferredModels,
  selectJudgeModels,
} from './src/lib/evaluationLogic.ts';
import {
  MIN_REQUIREMENTS_FOR_SCORE,
  SCORING_METHOD,
  evaluationResumeText,
  hasCompleteClassification,
  summarizeCalibratedFit,
  assessJdConfidence,
  computeDeterministicEvaluation,
  computeJdContentHash,
  type ClassifiedRequirementInput,
  type ExtractedRequirement,
} from './src/lib/deterministicScoring.ts';
import {
  buildEvaluationChain,
  extractStructuredJsonText,
  formatModelUsed,
  pickBestChatModel,
  resolveProviderConfigs,
  selectCrossProviderJudgeChain,
  type AvailableCouncilModels,
  type ModelTarget,
  type OpenAIProviderConfig,
  type ProviderConfigs,
} from './src/lib/modelCouncil.ts';
import {
  auditResumeGrounding,
  getProfileDisplayLabel,
  getResumeRegionGroup,
  getResumeRoleTrack,
} from './src/lib/resumeGuards.ts';
import {
  DEFAULT_ADMIN_EMAILS,
  DEFAULT_STANDARD_USER_EMAILS,
  createRateLimiter,
  isSafeHttpUrl,
  parseEmailAllowlist,
  resolveUserRole,
  sanitizeAckIds,
  verifyFirebaseIdToken,
  type SlidingWindowRateLimiter,
  type UserRole,
  type VerifiedFirebaseUser,
} from './src/lib/securityGuards.ts';
import type {
  BaseResume,
  EligibilityGates,
  FailedCandidateEval,
  FitEvaluation,
  JobPortal,
  JobRecord,
  RecommendedCandidateMatch,
  RegionCode,
  RequirementCategory,
  RequirementPriority,
  StoredRequirement,
} from './src/types.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;
const MODEL_ID = MODEL_DEEP;
const FAST_MODEL_ID = MODEL_HELIUM;
const LITE_MODEL_ID = MODEL_FAST;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in the server environment.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function isRetryableModelError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED')
  );
}

async function createInteractionWithFallback(
  ai: GoogleGenAI,
  params: Record<string, unknown>,
  models: string[] = [MODEL_ID, LITE_MODEL_ID, FAST_MODEL_ID]
): Promise<{ output_text?: string; modelUsed: string }> {
  let lastError: unknown;
  for (let i = 0; i < models.length; i += 1) {
    try {
      const res = await ai.interactions.create({
        ...params,
        model: models[i],
        stream: false,
      } as unknown as Parameters<GoogleGenAI['interactions']['create']>[0]);
      return {
        output_text: (res as { output_text?: string }).output_text,
        modelUsed: models[i],
      };
    } catch (err) {
      lastError = err;
      if (i < models.length - 1 && isRetryableModelError(err)) {
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

function getGeminiErrorStatusAndMessage(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  if (rawMessage.includes('GEMINI_API_KEY is not configured')) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured. Please check Settings > Secrets in AI Studio.',
    };
  }
  if (rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Gemini API authentication failed. Please verify your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (rawMessage.includes('RESOURCE_EXHAUSTED') || rawMessage.includes('429')) {
    return {
      status: 429,
      message: 'Gemini API rate limit or quota exceeded. Please retry shortly or check quota settings.',
    };
  }
  if (
    rawMessage.includes('503') ||
    rawMessage.includes('UNAVAILABLE') ||
    rawMessage.includes('high demand') ||
    rawMessage.includes('overloaded')
  ) {
    return {
      status: 503,
      message: 'Gemini is temporarily experiencing high demand. Please retry in a moment.',
    };
  }
  return { status: 500, message: rawMessage };
}

function timingSafeSecretEquals(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

interface PendingWebhookJob {
  id: string;
  receivedAt: string;
  title: string;
  company: string;
  location: string;
  portal: JobPortal;
  url: string;
  normalizedUrl: string;
  dedupKey: string;
  detectedRegion: RegionCode;
  rawJd: string;
}

const DATA_DIR = path.resolve(__dirname, '.data');
const WEBHOOK_QUEUE_PATH = path.resolve(DATA_DIR, 'webhook_queue.json');
const MAX_WEBHOOK_QUEUE = 100;

function loadWebhookQueueFromDisk(): PendingWebhookJob[] {
  try {
    if (!WEBHOOK_QUEUE_PATH.startsWith(DATA_DIR + path.sep)) return [];
    if (!fs.existsSync(WEBHOOK_QUEUE_PATH)) return [];
    const raw = fs.readFileSync(WEBHOOK_QUEUE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is PendingWebhookJob => typeof item === 'object' && item !== null && 'id' in item && 'title' in item && 'company' in item)
      .slice(0, MAX_WEBHOOK_QUEUE);
  } catch {
    return [];
  }
}

function saveWebhookQueueToDisk(queue: PendingWebhookJob[]): void {
  try {
    if (!WEBHOOK_QUEUE_PATH.startsWith(DATA_DIR + path.sep)) return;
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const tmpPath = path.resolve(DATA_DIR, 'webhook_queue.tmp.json');
    if (!tmpPath.startsWith(DATA_DIR + path.sep)) return;
    fs.writeFileSync(tmpPath, JSON.stringify(queue, null, 2), 'utf8');
    fs.renameSync(tmpPath, WEBHOOK_QUEUE_PATH);
  } catch (err) {
    console.error('Failed to persist webhook queue:', err);
  }
}

const pendingWebhookQueue: PendingWebhookJob[] = loadWebhookQueueFromDisk();

const ALLOWED_JOB_HOSTS = [
  'linkedin.com',
  'stepstone.de',
  'xing.com',
  'indeed.com',
  'indeed.de',
  'indeed.co.in',
  'indeed.co.uk',
  'indeed.ca',
  'naukri.com',
  'foundit.in',
  'monsterindia.com',
  'glassdoor.com',
  'glassdoor.de',
  'glassdoor.co.in',
  'glassdoor.co.uk',
  'instahyre.com',
  'ziprecruiter.com',
  'dice.com',
  'wellfound.com',
];

function isAllowedJobUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Explicitly block localhost, IPv4/IPv6 literals, and cloud metadata endpoints
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '169.254.169.254' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.includes(':') ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host)
    ) {
      return null;
    }
    const allowed = ALLOWED_JOB_HOSTS.some(
      (base) => host === base || host.endsWith(`.${base}`)
    );
    return allowed ? parsed : null;
  } catch {
    return null;
  }
}

function stripHtmlToReadableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function extractLinkedInJobId(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) return null;
    const match =
      parsed.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{7,12})(?:\/|$)/i) ||
      parsed.pathname.match(/\/jobs\/view\/(\d{7,12})/i);
    if (match?.[1]) return match[1];
    const currentJobId = parsed.searchParams.get('currentJobId');
    if (currentJobId && /^\d{7,12}$/.test(currentJobId)) return currentJobId;
    return null;
  } catch {
    return null;
  }
}

function extractJsonText(outputText: string | undefined): string {
  if (!outputText) return '{}';
  const trimmed = outputText.trim();
  if (trimmed.startsWith('```')) {
    return trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  }
  return trimmed;
}

function loadFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID?.trim()) {
    return process.env.FIREBASE_PROJECT_ID.trim();
  }
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { projectId?: string };
    return typeof parsed.projectId === 'string' ? parsed.projectId.trim() : '';
  } catch {
    return '';
  }
}

type AuthenticatedRequest = Request & {
  authUser?: VerifiedFirebaseUser & { role: UserRole };
};

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });
  app.use(express.json({ limit: '12mb' }));

  const firebaseProjectId = loadFirebaseProjectId();
  const configuredAdminEmails = parseEmailAllowlist(process.env.ADMIN_EMAILS);
  const adminEmailSet =
    configuredAdminEmails.size > 0
      ? configuredAdminEmails
      : new Set<string>(DEFAULT_ADMIN_EMAILS);
  const standardUserOnlySet = new Set<string>(DEFAULT_STANDARD_USER_EMAILS);

  const requireFirebaseAuth = async (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (!firebaseProjectId) {
      res.status(503).json({ error: 'Authentication project is not configured on the server.' });
      return;
    }
    const authHeader = req.headers.authorization || '';
    const idToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!idToken) {
      res.status(401).json({ error: 'Sign in with Google is required to access this endpoint.' });
      return;
    }

    const verified = await verifyFirebaseIdToken(idToken, firebaseProjectId);
    if (!verified.ok) {
      res.status(401).json({ error: verified.reason });
      return;
    }
    // Open access for any verified Google account; admin endpoints remain strictly guarded by requireAdmin.
    if (!verified.user.emailVerified) {
      res.status(403).json({
        error: 'A verified Google email address is required.',
      });
      return;
    }

    const role = resolveUserRole(
      verified.user.email,
      verified.user.emailVerified,
      adminEmailSet,
      standardUserOnlySet
    );
    req.authUser = { ...verified.user, role };
    next();
  };

  const requireAdmin = (
    req: AuthenticatedRequest,
    res: Response,
    next: NextFunction
  ) => {
    if (req.authUser?.role !== 'admin') {
      res.status(403).json({ error: 'Admin access is required for this action.' });
      return;
    }
    next();
  };

  const withRateLimit =
    (limiter: SlidingWindowRateLimiter, keyMode: 'user' | 'ip' = 'user') =>
    (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
      const key =
        keyMode === 'user' && req.authUser?.uid
          ? `uid:${req.authUser.uid}`
          : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;
      const result = limiter.check(key);
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          error: `Too many requests. Please wait ${result.retryAfterSec}s and try again.`,
        });
        return;
      }
      next();
    };

  const limitProvidersVerify = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 10 }));
  const limitExtractPdf = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 20 }));
  const limitParseEmail = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 30 }));
  const limitWebhookIngest = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 30 }), 'ip');
  const limitWebhookManage = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 30 }));
  const limitEnrichJd = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 40 }));
  const limitEvaluate = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 40 }));
  const limitTailor = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 25 }));
  const limitPrep = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 25 }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      model: MODEL_ID,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      webhookSecretConfigured: Boolean(process.env.INGEST_WEBHOOK_SECRET),
      authRequired: true,
      ownerAllowlistEnabled: false,
    });
  });

  app.get('/api/me', requireFirebaseAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({
      uid: req.authUser?.uid || '',
      email: req.authUser?.email || '',
      role: req.authUser?.role || 'user',
    });
  });

  // --- Multi-provider Model Discovery Cache (10 min TTL) & OpenAI-compatible runner ---
  const modelDiscoveryCache = new Map<
    string,
    { expiresAt: number; modelIds: string[] }
  >();

  async function discoverProviderModelIds(
    cfg: OpenAIProviderConfig,
    timeoutMs = 6000
  ): Promise<string[]> {
    const cached = modelDiscoveryCache.get(cfg.provider);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.modelIds;
    }
    try {
      const resp = await fetch(`${cfg.baseUrl}/models`, {
        headers: { Authorization: `Bearer ${cfg.apiKey}` },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!resp.ok) return [];
      const json = (await resp.json()) as { data?: Array<{ id?: string }> };
      const ids = (json.data || []).map((m) => m.id || '').filter(Boolean);
      modelDiscoveryCache.set(cfg.provider, {
        expiresAt: Date.now() + 10 * 60 * 1000,
        modelIds: ids,
      });
      return ids;
    } catch {
      return [];
    }
  }

  async function getAvailableCouncilModels(
    configs: ProviderConfigs
  ): Promise<AvailableCouncilModels> {
    const [nvIds, groqIds, xaiIds] = await Promise.all([
      configs.nvidia ? discoverProviderModelIds(configs.nvidia) : Promise.resolve([]),
      configs.groq ? discoverProviderModelIds(configs.groq) : Promise.resolve([]),
      configs.xai ? discoverProviderModelIds(configs.xai) : Promise.resolve([]),
    ]);
    return {
      gemini: Boolean(configs.gemini),
      nvidia: Boolean(configs.nvidia),
      groq: Boolean(configs.groq),
      xai: Boolean(configs.xai),
      ...(nvIds.length > 0
        ? {
            nvidiaFastModel: pickBestChatModel('nvidia', nvIds, 'fast') || undefined,
            nvidiaDeepModel: pickBestChatModel('nvidia', nvIds, 'deep') || undefined,
          }
        : {}),
      ...(groqIds.length > 0
        ? { groqModel: pickBestChatModel('groq', groqIds, 'fast') || undefined }
        : {}),
      ...(xaiIds.length > 0
        ? { xaiModel: pickBestChatModel('xai', xaiIds, 'deep') || undefined }
        : {}),
    };
  }

  async function callOpenAICompatibleJson(
    cfg: OpenAIProviderConfig,
    model: string,
    systemInstruction: string,
    prompt: string,
    timeoutMs = 28000,
    maxTokens = 3072
  ): Promise<string> {
    const url = `${cfg.baseUrl}/chat/completions`;
    const bodyBase = {
      model,
      temperature: 0,
      max_tokens: maxTokens,
      messages: [
        { role: 'system', content: systemInstruction },
        { role: 'user', content: prompt },
      ],
    };

    const doRequest = (includeResponseFormat: boolean) =>
      fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(
          includeResponseFormat
            ? { ...bodyBase, response_format: { type: 'json_object' } }
            : bodyBase
        ),
        signal: AbortSignal.timeout(timeoutMs),
      });

    let resp = await doRequest(true);
    if (resp.status === 400) {
      // Some open-weights reasoning endpoints reject json_object response_format; retry once without it.
      resp = await doRequest(false);
    }
    if (!resp.ok) {
      const errBody = await resp.text().catch(() => '');
      throw new Error(
        `${cfg.provider} (${model}) returned HTTP ${resp.status}${errBody ? `: ${errBody.slice(0, 180)}` : ''}`
      );
    }
    const json = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map((part) => part.text || '').join('');
    }
    throw new Error(`${cfg.provider} (${model}) returned empty chat content.`);
  }

  async function runCouncilStructuredCall<T>(params: {
    configs: ProviderConfigs;
    targets: ModelTarget[];
    systemInstruction: string;
    prompt: string;
    geminiSchema: Record<string, unknown>;
    validate: (obj: Record<string, unknown>) => obj is T & Record<string, unknown>;
    timeoutMs?: number;
    maxTokens?: number;
  }): Promise<{ parsed: T; target: ModelTarget }> {
    const errors: string[] = [];
    for (const target of params.targets) {
      try {
        let rawText: string | undefined;
        if (target.provider === 'gemini') {
          if (!params.configs.gemini) continue;
          const ai = getAiClient();
          const res = await ai.interactions.create({
            model: target.model,
            stream: false,
            store: false,
            generation_config: {
              temperature: 0,
            },
            system_instruction: params.systemInstruction,
            input: params.prompt,
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: params.geminiSchema,
            },
          } as unknown as Parameters<GoogleGenAI['interactions']['create']>[0]);
          rawText = (res as { output_text?: string }).output_text;
        } else {
          const cfg = params.configs[target.provider];
          if (!cfg) continue;
          rawText = await callOpenAICompatibleJson(
            cfg,
            target.model,
            params.systemInstruction,
            params.prompt,
            params.timeoutMs ?? 28000,
            params.maxTokens ?? 3072
          );
        }

        const candidate = JSON.parse(extractStructuredJsonText(rawText)) as Record<string, unknown>;
        if (!params.validate(candidate)) {
          throw new Error(`${target.provider}:${target.model} returned JSON missing required fields.`);
        }
        return { parsed: candidate, target };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`${formatModelUsed(target.provider, target.model)} => ${msg.slice(0, 140)}`);
      }
    }
    throw new Error(`All configured model council targets failed: ${errors.join(' | ')}`);
  }

  // Safe server-side check for all configured LLM API keys (admin only, never returns key values).
  app.get('/api/providers/verify', requireFirebaseAuth, requireAdmin, limitProvidersVerify, async (_req: Request, res: Response) => {
    const configs = resolveProviderConfigs(process.env);
    const detectedEnvNames = Object.keys(process.env)
      .filter((k) => /gemini|nvidia|nim|groq|grok|xai|deepseek|openrouter/i.test(k))
      .sort();

    const probeOpenAI = async (cfg: OpenAIProviderConfig | null, label: string) => {
      if (!cfg) {
        return { provider: label, configured: false };
      }
      const started = Date.now();
      try {
        const resp = await fetch(`${cfg.baseUrl}/models`, {
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          signal: AbortSignal.timeout(8000),
        });
        if (!resp.ok) {
          return {
            provider: label,
            envName: cfg.envName,
            configured: true,
            reachable: true,
            authOk: false,
            httpStatus: resp.status,
            latencyMs: Date.now() - started,
            error: `Endpoint responded HTTP ${resp.status}.`,
          };
        }
        const json = (await resp.json()) as { data?: Array<{ id?: string }> };
        const allIds = (json.data || []).map((m) => m.id || '').filter(Boolean);
        modelDiscoveryCache.set(cfg.provider, {
          expiresAt: Date.now() + 10 * 60 * 1000,
          modelIds: allIds,
        });
        const bestFast = pickBestChatModel(cfg.provider, allIds, 'fast');
        const bestDeep = pickBestChatModel(cfg.provider, allIds, 'deep');
        const probeModel = bestFast || bestDeep || allIds[0];

        // NVIDIA /models can return 200 unauthenticated; run a tiny 4-token chat probe for every provider to confirm auth + inference.
        let chatOk = false;
        let chatStatus = 0;
        let chatLatencyMs = Date.now() - started;
        let chatError: string | undefined;
        if (probeModel) {
          const chatStart = Date.now();
          const chatResp = await fetch(`${cfg.baseUrl}/chat/completions`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: probeModel,
              messages: [{ role: 'user', content: 'Reply OK' }],
              max_tokens: 4,
            }),
            signal: AbortSignal.timeout(12000),
          });
          chatLatencyMs = Date.now() - chatStart;
          chatStatus = chatResp.status;
          chatOk = chatResp.ok;
          if (!chatResp.ok) {
            const errTxt = await chatResp.text().catch(() => '');
            chatError = `Chat probe HTTP ${chatResp.status} on ${probeModel}${errTxt ? `: ${errTxt.slice(0, 140)}` : ''}`;
          }
        }

        return {
          provider: label,
          envName: cfg.envName,
          configured: true,
          reachable: true,
          authOk: chatOk,
          httpStatus: chatStatus || resp.status,
          latencyMs: chatLatencyMs,
          modelCount: allIds.length,
          selectedFastModel: bestFast,
          selectedDeepModel: bestDeep,
          sampleModels: allIds.slice(0, 6),
          ...(chatError ? { error: chatError } : {}),
        };
      } catch (err) {
        return {
          provider: label,
          envName: cfg.envName,
          configured: true,
          reachable: false,
          authOk: false,
          latencyMs: Date.now() - started,
          error: err instanceof Error ? err.message : 'Request failed.',
        };
      }
    };

    const results = await Promise.all([
      Promise.resolve({
        provider: 'gemini',
        envName: configs.gemini?.envName,
        configured: Boolean(configs.gemini),
        reachable: Boolean(configs.gemini),
      }),
      probeOpenAI(configs.nvidia, 'nvidia'),
      probeOpenAI(configs.groq, 'groq'),
      probeOpenAI(configs.xai, 'xai'),
    ]);

    res.json({
      detectedEnvNames,
      results,
    });
  });

  // 1. PDF Base Resume Extraction via Gemini Multimodal Document Input
  app.post('/api/resumes/extract-pdf', requireFirebaseAuth, limitExtractPdf, async (req: Request, res: Response) => {
    try {
      const { base64Data, fileName, region } = req.body as {
        base64Data?: string;
        fileName?: string;
        region?: RegionCode;
      };
      if (!base64Data || typeof base64Data !== 'string') {
        res.status(400).json({ error: 'Missing base64Data for PDF extraction.' });
        return;
      }
      if (base64Data.length > 10_000_000) {
        res.status(413).json({ error: 'PDF payload exceeds 7MB limit.' });
        return;
      }

      const ai = getAiClient();
      const profileLabel = typeof region === 'string' && region.trim() ? region.trim() : 'target';
      const interaction = await createInteractionWithFallback(ai, {
        system_instruction:
          'You extract resume PDFs into clean, faithful Markdown. Preserve every metric, tool, company, title, date, and header verbatim. Never invent or embellish facts.',
        input: [
          {
            type: 'document',
            mime_type: 'application/pdf',
            data: base64Data,
          },
          {
            type: 'text',
            text: `Convert this resume (${fileName || 'resume.pdf'}, profile: ${profileLabel}) into clean structured Markdown. Output only the Markdown text.`,
          },
        ],
        store: false,
      });

      const markdownContent = interaction.output_text?.trim() || '';
      if (!markdownContent) {
        res.status(502).json({ error: 'Empty extraction result returned from Gemini.' });
        return;
      }

      res.json({ markdownContent });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // 1b. Suggest job-search & exclusion keywords from the user's real uploaded resume(s)
  const limitSuggestKeywords = withRateLimit(createRateLimiter({ windowMs: 60_000, maxRequests: 15 }));
  app.post('/api/resumes/suggest-keywords', requireFirebaseAuth, limitSuggestKeywords, async (req: Request, res: Response) => {
    try {
      const { resumes: inputResumes } = req.body as {
        resumes?: Array<{ label?: string; region?: string; headerLine?: string; markdownContent?: string }>;
      };
      const usable = (Array.isArray(inputResumes) ? inputResumes : []).filter(
        (r) => typeof r?.markdownContent === 'string' && r.markdownContent.trim().length >= 40
      );
      if (usable.length === 0) {
        res.status(400).json({
          error: 'Upload or paste at least one resume profile before asking AI to suggest job-search keywords.',
        });
        return;
      }

      const combinedResumes = usable
        .slice(0, 4)
        .map(
          (r) =>
            `PROFILE: ${(r.label || r.region || 'Resume').slice(0, 80)}\nHEADER: ${(r.headerLine || '').slice(0, 200)}\n${(r.markdownContent || '').slice(0, 10000)}`
        )
        .join('\n\n---\n\n');

      const ai = getAiClient();
      const interaction = await createInteractionWithFallback(
        ai,
        {
          system_instruction: `You are a career search strategist. Read the candidate's resume(s) and return ONLY a valid JSON object with:
- "searchKeywords": 8 to 14 concise, high-signal job title/role/core-skill keywords suitable for job alert searches (grounded strictly in the resume; lowercase or title case).
- "excludeKeywords": 6 to 12 concise keywords for common unrelated roles/domains that should be skipped before evaluation (for example, unrelated job functions such as sales, HR, accounting, or unrelated tech stacks NOT in the resume).
- "routingKeywordsByProfile": object mapping each profile label/name to 4 to 8 location/work-mode/role keywords extracted from its header or focus (or empty array if none are obvious).
- "gmailKeywordHint": a short Gmail search OR group of 4-6 core role terms (no sender filter), e.g. ("Role A" OR "Role B" OR "Skill C").
Never invent skills or locations not present in the provided resume text.`,
          input: combinedResumes,
          store: false,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
          },
        },
        [FAST_MODEL_ID, LITE_MODEL_ID, MODEL_ID]
      );

      const rawJson = extractStructuredJsonText(interaction.output_text);
      const parsed = JSON.parse(rawJson) as {
        searchKeywords?: unknown;
        excludeKeywords?: unknown;
        routingKeywordsByProfile?: unknown;
        gmailKeywordHint?: unknown;
      };

      const toCleanList = (val: unknown, max: number): string[] =>
        Array.isArray(val)
          ? Array.from(
              new Set(
                val
                  .filter((x): x is string => typeof x === 'string')
                  .map((s) => s.trim())
                  .filter((s) => s.length >= 2 && s.length <= 60)
              )
            ).slice(0, max)
          : [];

      const routingOut: Record<string, string[]> = {};
      if (parsed.routingKeywordsByProfile && typeof parsed.routingKeywordsByProfile === 'object') {
        for (const [k, v] of Object.entries(parsed.routingKeywordsByProfile as Record<string, unknown>)) {
          const clean = toCleanList(v, 10);
          if (clean.length > 0) routingOut[k.slice(0, 80)] = clean;
        }
      }

      res.json({
        searchKeywords: toCleanList(parsed.searchKeywords, 14),
        excludeKeywords: toCleanList(parsed.excludeKeywords, 12),
        routingKeywordsByProfile: routingOut,
        gmailKeywordHint:
          typeof parsed.gmailKeywordHint === 'string'
            ? parsed.gmailKeywordHint.trim().slice(0, 240)
            : '',
      });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // 2. Gmail Alert Import (Paste Fallback + OAuth-ready endpoint)
  app.post('/api/ingest/parse-email', requireFirebaseAuth, limitParseEmail, async (req: Request, res: Response) => {
    try {
      const { mode, emailBody, queryFilter, maxResults } = req.body as {
        mode?: 'paste' | 'oauth';
        emailBody?: string;
        queryFilter?: string;
        maxResults?: number;
      };
      const boundedMaxResults = Math.max(1, Math.min(25, Number(maxResults) || 10));

      interface GmailPayloadPart {
        mimeType?: string;
        body?: { data?: string };
        parts?: GmailPayloadPart[];
        headers?: Array<{ name: string; value: string }>;
      }

      interface ScannedEmailRecord {
        id: string;
        from: string;
        subject: string;
        date: string;
        detectedLinksCount: number;
        extractedCount: number;
        parseError?: string;
      }

      interface NormalizedExtractedJob {
        title: string;
        company: string;
        location: string;
        portal: JobPortal;
        url: string;
        normalizedUrl: string;
        dedupKey: string;
        detectedRegion: RegionCode;
        rawJd: string;
      }

      const decodeHtmlEntities = (str: string): string =>
        str
          .replace(/&amp;/gi, '&')
          .replace(/&lt;/gi, '<')
          .replace(/&gt;/gi, '>')
          .replace(/&quot;/gi, '"')
          .replace(/&#39;/gi, "'")
          .replace(/&#x3D;/gi, '=')
          .replace(/&#x2F;/gi, '/')
          .replace(/&nbsp;/gi, ' ')
          .replace(/&#(\d+);/g, (_m, dec: string) => {
            const code = Number(dec);
            return Number.isFinite(code) && code > 0 && code < 1114111 ? String.fromCharCode(code) : ' ';
          });

      const decodeBase64Url = (encoded: string): string => {
        const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
        return Buffer.from(normalized, 'base64').toString('utf8');
      };

      const compactEmailUrl = (rawHref: string): string => {
        const decoded = decodeHtmlEntities(rawHref).trim();
        if (!decoded || !/^https?:\/\//i.test(decoded)) return '';
        try {
          const parsed = new URL(decoded);
          const host = parsed.hostname.toLowerCase();
          const pathLower = parsed.pathname.toLowerCase();

          // LinkedIn: keep canonical job view URLs only; drop all noise/tracking links
          if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
            const directId =
              parsed.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{7,12})(?:\/|$)/i)?.[1] ||
              parsed.pathname.match(/\/externalApply\/(\d{7,12})(?:\/|$)/i)?.[1] ||
              parsed.pathname.match(/\/jobs\/view\/(\d{7,12})/i)?.[1];
            const currentJobId = parsed.searchParams.get('currentJobId');
            const jobId =
              directId || (currentJobId && /^\d{7,12}$/.test(currentJobId) ? currentJobId : '');
            return jobId ? `https://www.linkedin.com/jobs/view/${jobId}` : '';
          }

          // Drop common email boilerplate links
          if (
            /unsubscribe|privacy|preferences|psettings|settings|optout|opt-out|help|safety|terms|manage-alert|notifications/i.test(
              pathLower
            )
          ) {
            return '';
          }

          const isKnownPortal = ALLOWED_JOB_HOSTS.some(
            (base) => host === base || host.endsWith(`.${base}`)
          );
          const looksLikeJobLink = /\/job|\/jobs|\/career|\/position|\/opening|\/vacancy|workday|greenhouse|lever|ashby/i.test(
            `${host}${pathLower}`
          );
          if (!isKnownPortal && !looksLikeJobLink) {
            return '';
          }

          const keepParams = new URLSearchParams();
          for (const key of ['jk', 'vjk', 'jobId', 'job_id', 'id', 'postingId']) {
            const val = parsed.searchParams.get(key);
            if (val && val.length <= 64) keepParams.set(key, val);
          }
          const qs = keepParams.toString();
          return `${parsed.protocol.toLowerCase()}//${host}${parsed.pathname.replace(/\/+$/, '')}${qs ? `?${qs}` : ''}`;
        } catch {
          return '';
        }
      };

      const extractUniqueJobLinks = (rawHtml: string, rawPlain: string): string[] => {
        const found = new Set<string>();
        const decodedHtml = decodeHtmlEntities(rawHtml);
        const decodedPlain = decodeHtmlEntities(rawPlain);

        // Scan explicit href attributes
        const hrefRegex = /href=["'](https?:\/\/[^"'\s>]+)["']/gi;
        for (const match of decodedHtml.matchAll(hrefRegex)) {
          const compact = compactEmailUrl(match[1]);
          if (compact) found.add(compact);
        }

        // Scan raw URLs in plain text & html fallback
        const urlRegex = /https?:\/\/[^\s<>"')\]}]+/gi;
        for (const match of decodedPlain.matchAll(urlRegex)) {
          const compact = compactEmailUrl(match[0]);
          if (compact) found.add(compact);
        }
        // LinkedIn job ID pattern safety net inside any HTML
        const liIdRegex =
          /linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/\s"'<>?-]*-)?(\d{7,12})(?:[/?#"'&\s]|$)/gi;
        for (const match of decodedHtml.matchAll(liIdRegex)) {
          if (match[1]) found.add(`https://www.linkedin.com/jobs/view/${match[1]}`);
        }
        for (const match of decodedPlain.matchAll(liIdRegex)) {
          if (match[1]) found.add(`https://www.linkedin.com/jobs/view/${match[1]}`);
        }

        return Array.from(found);
      };

      const compactPlainText = (rawPlain: string): string =>
        decodeHtmlEntities(rawPlain)
          .replace(/https?:\/\/[^\s<>"')\]}]+/gi, (rawUrl) => {
            const compact = compactEmailUrl(rawUrl);
            return compact || '';
          })
          .replace(/\r/g, '')
          .replace(/[ \t]{2,}/g, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim();

      const compactHtmlText = (rawHtml: string): string => {
        if (!rawHtml.trim()) return '';
        return decodeHtmlEntities(
          rawHtml
            .replace(/<style[\s\S]*?<\/style>/gi, ' ')
            .replace(/<script[\s\S]*?<\/script>/gi, ' ')
            .replace(/<!--[\s\S]*?-->/g, ' ')
            .replace(
              /<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
              (_m, href: string, inner: string) => {
                const label = inner
                  .replace(/<img[^>]*alt=["']([^"']*)["'][^>]*>/gi, ' $1 ')
                  .replace(/<[^>]+>/g, ' ')
                  .replace(/\s+/g, ' ')
                  .trim();
                const compact = compactEmailUrl(href);
                if (!compact) return label ? `${label} ` : '';
                return label ? `${label} [${compact}] ` : `[${compact}] `;
              }
            )
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
            .replace(/<[^>]+>/g, ' ')
        )
          .replace(/[ \t]+/g, ' ')
          .replace(/\n\s*\n+/g, '\n')
          .trim();
      };

      const extractReadableEmail = (
        part: GmailPayloadPart | undefined
      ): { text: string; detectedJobLinks: string[] } => {
        if (!part) return { text: '', detectedJobLinks: [] };
        let plain = '';
        let html = '';

        const walk = (node: GmailPayloadPart) => {
          if (node.body?.data) {
            if (node.mimeType === 'text/plain') {
              plain += `${decodeBase64Url(node.body.data)}\n`;
            } else if (node.mimeType === 'text/html') {
              html += `${decodeBase64Url(node.body.data)}\n`;
            }
          }
          if (Array.isArray(node.parts)) {
            for (const child of node.parts) {
              walk(child);
            }
          }
        };

        walk(part);
        const detectedJobLinks = extractUniqueJobLinks(html, plain);
        const cleanedPlain = compactPlainText(plain);
        const cleanedHtml = compactHtmlText(html);

        const plainLinkHits = cleanedPlain.match(/https?:\/\/www\.linkedin\.com\/jobs\/view\/\d+/gi)?.length || 0;
        const htmlLinkHits = cleanedHtml.match(/https?:\/\/www\.linkedin\.com\/jobs\/view\/\d+/gi)?.length || 0;

        let bestText = '';
        if (cleanedHtml && (htmlLinkHits > plainLinkHits || !cleanedPlain)) {
          bestText = cleanedHtml;
        } else if (cleanedPlain) {
          bestText = cleanedPlain;
        } else {
          bestText = cleanedHtml;
        }

        // Trim trailing unsubscribe/footer sections after the last job content if huge
        return {
          text: bestText.slice(0, 24_000),
          detectedJobLinks,
        };
      };

      const ai = getAiClient();

      const parseLinkedInDigestDeterministically = (
        compactText: string,
        fromHeader: string
      ): NormalizedExtractedJob[] => {
        const lines = compactText
          .split(/\n+/)
          .map((l) => l.trim())
          .filter(Boolean);
        const skipLabelRegex =
          /^(view job|see job|apply|apply now|easy apply|learn more|show more|see all jobs|manage alerts?|unsubscribe|view all)$/i;
        const jobMap = new Map<
          string,
          { url: string; title: string; lineIndex: number; snippetLines: string[] }
        >();
        const liLinkRegex = /(.*?)\s*\[(https:\/\/www\.linkedin\.com\/jobs\/view\/(\d{7,12}))\]/gi;

        for (let i = 0; i < lines.length; i += 1) {
          const line = lines[i];
          const matches = Array.from(line.matchAll(liLinkRegex));
          for (const m of matches) {
            const rawLabel = (m[1] || '').replace(/^[-*•\d.\s]+/, '').trim();
            const canonicalUrl = m[2];
            const jobId = m[3];
            const existing = jobMap.get(jobId);
            const cleanLabel = rawLabel && !skipLabelRegex.test(rawLabel) ? rawLabel : '';
            if (!existing) {
              const snippetLines: string[] = [];
              for (let k = i + 1; k < Math.min(lines.length, i + 4); k += 1) {
                const nextLine = lines[k];
                if (/\[https:\/\/www\.linkedin\.com\/jobs\/view\/\d+\]/i.test(nextLine)) break;
                if (skipLabelRegex.test(nextLine)) continue;
                snippetLines.push(nextLine);
              }
              jobMap.set(jobId, {
                url: canonicalUrl,
                title: cleanLabel || `LinkedIn Job ${jobId}`,
                lineIndex: i,
                snippetLines,
              });
            } else if (
              existing.title.startsWith('LinkedIn Job ') &&
              cleanLabel
            ) {
              existing.title = cleanLabel;
            }
          }
        }

        const results: NormalizedExtractedJob[] = [];
        for (const entry of jobMap.values()) {
          if (entry.title.startsWith('LinkedIn Job ') && entry.snippetLines.length === 0) {
            continue;
          }
          let company = 'Unspecified Company';
          let location = 'Unspecified';
          const firstMeta = entry.snippetLines[0] || '';
          if (firstMeta.includes('·')) {
            const parts = firstMeta.split('·').map((p) => p.trim()).filter(Boolean);
            if (parts[0]) company = parts[0];
            if (parts[1]) location = parts[1];
          } else if (firstMeta) {
            company = firstMeta;
            if (entry.snippetLines[1] && !/actively recruiting|easy apply|connections?/i.test(entry.snippetLines[1])) {
              location = entry.snippetLines[1].split('·')[0].trim();
            }
          }
          const rawJd = [
            `${entry.title} at ${company}`,
            location !== 'Unspecified' ? `Location: ${location}` : '',
            ...entry.snippetLines,
            `Source: ${fromHeader}`,
          ]
            .filter(Boolean)
            .join('\n')
            .slice(0, 40000);
          const normalizedUrl = normalizeJobUrl(entry.url);
          results.push({
            title: entry.title.slice(0, 200),
            company: company.slice(0, 160),
            location: location.slice(0, 160),
            portal: 'LinkedIn',
            url: entry.url,
            normalizedUrl,
            dedupKey: buildDedupKey(company, entry.title, location),
            detectedRegion: detectTargetRegion(location, 'LinkedIn', entry.url, rawJd),
            rawJd,
          });
        }
        return results;
      };

      const extractJobsFromSingleEmail = async (params: {
        from: string;
        subject: string;
        date: string;
        text: string;
        detectedJobLinks: string[];
      }): Promise<NormalizedExtractedJob[]> => {
        const deterministicJobs = parseLinkedInDigestDeterministically(params.text, params.from);
        const linksBlock =
          params.detectedJobLinks.length > 0
            ? `\n\nCanonical job listing URLs detected in this email (${params.detectedJobLinks.length}):\n${params.detectedJobLinks.slice(0, 60).join('\n')}`
            : '';

        let llmJobs: NormalizedExtractedJob[] = [];
        try {
          const interaction = await createInteractionWithFallback(
            ai,
            {
              system_instruction:
                'You parse job alert digest emails from LinkedIn (including jobalerts-noreply@linkedin.com), Indeed, Naukri, Foundit, StepStone, XING, Glassdoor, Instahyre, or company portals. A SINGLE email often contains 5 to 25+ distinct job listings. Extract EVERY SINGLE distinct job listing you find — never stop after the first 1 or 2. Use the exact canonical job URL from the email whenever available. Never invent jobs not present in the email.',
              input: `From: ${params.from}\nSubject: ${params.subject}\nDate: ${params.date}\n\nEmail Content:\n${params.text}${linksBlock}\n\nExtract every distinct job listing as JSON. Include a concise rawJd snippet summarizing whatever title, company, location, salary, badges, or description text appears for that role in the email.`,
              store: false,
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: {
                  type: 'object',
                  properties: {
                    jobs: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          title: { type: 'string' },
                          company: { type: 'string' },
                          location: { type: 'string' },
                          portal: { type: 'string' },
                          url: { type: 'string' },
                          rawJd: { type: 'string' },
                        },
                        required: ['title', 'company', 'location', 'portal', 'url', 'rawJd'],
                      },
                    },
                  },
                  required: ['jobs'],
                },
              },
            },
            [FAST_MODEL_ID, LITE_MODEL_ID, MODEL_ID]
          );

          const parsed = JSON.parse(extractJsonText(interaction.output_text)) as {
            jobs?: Array<{
              title?: string;
              company?: string;
              location?: string;
              portal?: string;
              url?: string;
              rawJd?: string;
            }>;
          };

          llmJobs = (parsed.jobs || [])
            .filter((j) => j.title && j.company)
            .map((j) => {
              const title = String(j.title).trim().slice(0, 200);
              const company = String(j.company).trim().slice(0, 160);
              const location = String(j.location || 'Unspecified').trim().slice(0, 160);
              const portal = normalizePortal(j.portal || params.from);
              const rawUrl = decodeHtmlEntities(String(j.url || '').trim()).slice(0, 1000);
              const url = canonicalizeLinkedInJobUrl(rawUrl).slice(0, 1000);
              const normalizedUrl = normalizeJobUrl(url);
              const rawJd = String(j.rawJd || `${title} at ${company} (${location})`)
                .trim()
                .slice(0, 40000);
              const detectedRegion = detectTargetRegion(location, portal, url, rawJd);
              return {
                title,
                company,
                location,
                portal,
                url,
                normalizedUrl,
                dedupKey: buildDedupKey(company, title, location),
                detectedRegion,
                rawJd,
              };
            });
        } catch (err) {
          if (deterministicJobs.length === 0) {
            throw err;
          }
          return deterministicJobs;
        }

        // Merge Gemini jobs with any LinkedIn job cards deterministic parser caught that Gemini missed
        return dedupeExtracted([...llmJobs, ...deterministicJobs]);
      };

      const dedupeExtracted = (items: NormalizedExtractedJob[]): NormalizedExtractedJob[] => {
        const seen = new Set<string>();
        const out: NormalizedExtractedJob[] = [];
        for (const item of items) {
          const key = item.normalizedUrl || item.dedupKey;
          if (!seen.has(key)) {
            seen.add(key);
            out.push(item);
          }
        }
        return out;
      };

      const scannedMessages: ScannedEmailRecord[] = [];
      const allExtracted: NormalizedExtractedJob[] = [];

      if (mode === 'oauth') {
        const gmailHeader = req.headers['x-gmail-access-token'];
        const token = typeof gmailHeader === 'string' ? gmailHeader.trim() : '';
        if (!token) {
          res.status(401).json({
            error:
              'Gmail access token not provided. Sign in with Google to connect Gmail or use the "Paste Alert Email Body" tab.',
            oauthRequired: true,
          });
          return;
        }

        const gmailQuery =
          queryFilter && typeof queryFilter === 'string' && queryFilter.trim()
            ? queryFilter.trim()
            : `${ALL_PORTAL_SENDERS_QUERY} newer_than:7d`;
        const listRes = await fetch(
          `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${boundedMaxResults}&q=${encodeURIComponent(gmailQuery)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!listRes.ok) {
          const text = await listRes.text();
          res.status(listRes.status).json({
            error: `Gmail API request failed (${listRes.status}): ${text.slice(0, 240)}`,
          });
          return;
        }
        const listJson = (await listRes.json()) as { messages?: Array<{ id: string }> };
        const messageIds = (listJson.messages || []).slice(0, boundedMaxResults);
        if (messageIds.length === 0) {
          res.json({
            jobs: [],
            scannedMessages: [],
            message: `No emails matched Gmail query: "${gmailQuery}". Check the sender address or widen the date range (e.g. newer_than:14d or newer_than:30d).`,
          });
          return;
        }

        const fetchedEmails: Array<{
          id: string;
          from: string;
          subject: string;
          date: string;
          text: string;
          detectedJobLinks: string[];
        }> = [];

        for (const msg of messageIds) {
          const msgRes = await fetch(
            `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(msg.id)}?format=full`,
            { headers: { Authorization: `Bearer ${token}` } }
          );
          if (msgRes.ok) {
            const msgData = (await msgRes.json()) as {
              id?: string;
              snippet?: string;
              payload?: GmailPayloadPart;
            };
            const headers = msgData.payload?.headers || [];
            const subjectHeader =
              headers.find((h) => h.name.toLowerCase() === 'subject')?.value || '(No Subject)';
            const fromHeader =
              headers.find((h) => h.name.toLowerCase() === 'from')?.value || 'Unknown Sender';
            const dateHeader =
              headers.find((h) => h.name.toLowerCase() === 'date')?.value || '';
            const extracted = extractReadableEmail(msgData.payload);
            const text = extracted.text || msgData.snippet || '';
            fetchedEmails.push({
              id: msg.id,
              from: fromHeader,
              subject: subjectHeader,
              date: dateHeader,
              text,
              detectedJobLinks: extracted.detectedJobLinks,
            });
          }
        }

        // Parse each email individually (concurrency = 2) so large multi-job digests never truncate
        const concurrency = 2;
        for (let i = 0; i < fetchedEmails.length; i += concurrency) {
          const slice = fetchedEmails.slice(i, i + concurrency);
          const chunkResults = await Promise.all(
            slice.map(async (email) => {
              try {
                const jobs = await extractJobsFromSingleEmail(email);
                return { email, jobs, parseError: undefined as string | undefined };
              } catch (err) {
                const errMsg = err instanceof Error ? err.message : 'Failed to parse email';
                return { email, jobs: [] as NormalizedExtractedJob[], parseError: errMsg };
              }
            })
          );

          for (const entry of chunkResults) {
            scannedMessages.push({
              id: entry.email.id,
              from: entry.email.from,
              subject: entry.email.subject,
              date: entry.email.date,
              detectedLinksCount: entry.email.detectedJobLinks.length,
              extractedCount: entry.jobs.length,
              parseError: entry.parseError,
            });
            allExtracted.push(...entry.jobs);
          }
        }

        const deduped = dedupeExtracted(allExtracted);
        res.json({
          jobs: deduped,
          scannedMessages,
          message:
            deduped.length === 0
              ? `Read ${scannedMessages.length} email(s) matching "${gmailQuery}" but extracted 0 jobs. Check the per-email link counts below.`
              : undefined,
        });
        return;
      }

      if (!emailBody || typeof emailBody !== 'string' || emailBody.trim().length < 20) {
        res
          .status(400)
          .json({ error: 'Please paste a job alert email body (at least 20 characters).' });
        return;
      }
      const detectedJobLinks = extractUniqueJobLinks(emailBody, emailBody);
      const compactBody =
        emailBody.includes('<a') || emailBody.includes('<html')
          ? compactHtmlText(emailBody)
          : compactPlainText(emailBody);
      const jobs = await extractJobsFromSingleEmail({
        from: 'Pasted Alert Email',
        subject: 'Manual Paste',
        date: new Date().toISOString(),
        text: compactBody.slice(0, 40_000),
        detectedJobLinks,
      });
      const deduped = dedupeExtracted(jobs);
      res.json({
        jobs: deduped,
        scannedMessages: [
          {
            id: 'paste_1',
            from: 'Pasted Alert Email',
            subject: 'Manual Paste',
            date: new Date().toISOString(),
            detectedLinksCount: detectedJobLinks.length,
            extractedCount: deduped.length,
          },
        ],
      });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // 3. External Webhook / Apify Sync Endpoint
  app.post('/api/ingest/webhook', limitWebhookIngest, (req: Request, res: Response) => {
    const expectedSecret = process.env.INGEST_WEBHOOK_SECRET;
    if (!expectedSecret) {
      res.status(503).json({
        error: 'INGEST_WEBHOOK_SECRET is not configured on the server. Set it in Settings > Secrets.',
      });
      return;
    }

    const headerSecret = req.headers['x-ingest-secret'];
    const authHeader = req.headers.authorization;
    const provided =
      typeof headerSecret === 'string'
        ? headerSecret
        : authHeader?.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : '';

    if (!provided || !timingSafeSecretEquals(provided, expectedSecret)) {
      res.status(401).json({ error: 'Unauthorized webhook secret.' });
      return;
    }

    const body = req.body as unknown;
    const rawItems = Array.isArray(body)
      ? body
      : typeof body === 'object' && body !== null && Array.isArray((body as { jobs?: unknown[] }).jobs)
        ? (body as { jobs: unknown[] }).jobs
        : [body];

    const accepted: PendingWebhookJob[] = [];
    for (const item of rawItems) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      const title = String(rec.title || rec.positionName || rec.jobTitle || '').trim();
      const company = String(rec.company || rec.companyName || '').trim();
      if (!title || !company) continue;
      const location = String(rec.location || rec.jobLocation || 'Remote / Unspecified').trim();
      const portal = normalizePortal(String(rec.portal || rec.source || 'Other'));
      const rawUrl = String(rec.url || rec.jobUrl || '').trim().slice(0, 1000);
      const url = isSafeHttpUrl(rawUrl) ? rawUrl : '';
      const rawJd = String(rec.rawJd || rec.description || rec.descriptionText || `${title} at ${company}`).trim().slice(0, 40000);
      const normalizedUrl = normalizeJobUrl(url);
      const dedupKey = buildDedupKey(company, title, location);
      const detectedRegion = detectTargetRegion(location, portal, url, rawJd);

      const duplicateInQueue = pendingWebhookQueue.some(
        (q) => (normalizedUrl && q.normalizedUrl === normalizedUrl) || q.dedupKey === dedupKey
      );
      if (duplicateInQueue) continue;

      const entry: PendingWebhookJob = {
        id: `wh_${crypto.randomUUID()}`,
        receivedAt: new Date().toISOString(),
        title: title.slice(0, 200),
        company: company.slice(0, 160),
        location: location.slice(0, 160),
        portal,
        url,
        normalizedUrl,
        dedupKey,
        detectedRegion,
        rawJd,
      };
      pendingWebhookQueue.unshift(entry);
      accepted.push(entry);
    }

    if (pendingWebhookQueue.length > MAX_WEBHOOK_QUEUE) {
      pendingWebhookQueue.length = MAX_WEBHOOK_QUEUE;
    }
    saveWebhookQueueToDisk(pendingWebhookQueue);

    res.status(202).json({
      acceptedCount: accepted.length,
      queueSize: pendingWebhookQueue.length,
    });
  });

  app.get('/api/ingest/webhook/pending', requireFirebaseAuth, requireAdmin, limitWebhookManage, (_req: Request, res: Response) => {
    res.json({ jobs: pendingWebhookQueue, persisted: true });
  });

  app.post('/api/ingest/webhook/ack', requireFirebaseAuth, requireAdmin, limitWebhookManage, (req: Request, res: Response) => {
    const { ids } = req.body as { ids?: unknown };
    const safeIds = sanitizeAckIds(ids);
    if (safeIds.length > 0) {
      const idSet = new Set(safeIds);
      for (let i = pendingWebhookQueue.length - 1; i >= 0; i -= 1) {
        if (idSet.has(pendingWebhookQueue[i].id)) {
          pendingWebhookQueue.splice(i, 1);
        }
      }
      saveWebhookQueueToDisk(pendingWebhookQueue);
    }
    res.json({ remaining: pendingWebhookQueue.length });
  });

  // 3b. Enrich full job description from public allowlisted job listing URL
  app.post('/api/jobs/enrich-jd', requireFirebaseAuth, limitEnrichJd, async (req: Request, res: Response) => {
    const { url, title, company, fallbackJd, fastMode } = req.body as {
      url?: string;
      title?: string;
      company?: string;
      fallbackJd?: string;
      fastMode?: boolean;
    };
    const safeFallback = typeof fallbackJd === 'string' ? fallbackJd.trim() : '';
    if (!url || typeof url !== 'string' || !url.trim()) {
      res.json({
        fullJd: safeFallback,
        canonicalUrl: '',
        enriched: false,
        source: 'fallback',
        note: 'No listing URL available; using alert snippet.',
      });
      return;
    }

    const canonicalUrl = canonicalizeLinkedInJobUrl(url);
    const parsedUrl = isAllowedJobUrl(canonicalUrl);
    if (!parsedUrl) {
      res.json({
        fullJd: safeFallback,
        canonicalUrl,
        enriched: false,
        source: 'fallback',
        note: 'URL is outside the supported job portal allowlist; kept original snippet.',
      });
      return;
    }

    // Step 1: LinkedIn public guest endpoint when numeric job ID is present
    const linkedInJobId = extractLinkedInJobId(canonicalUrl);
    if (linkedInJobId) {
      try {
        const guestUrl = `https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/${linkedInJobId}`;
        const guestRes = await fetch(guestUrl, {
          headers: {
            'User-Agent':
              'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml',
          },
          signal: AbortSignal.timeout(fastMode ? 6000 : 9000),
          redirect: 'error',
        });
        if (guestRes.ok) {
          const html = await guestRes.text();
          const descMatch = html.match(
            /class="[^"]*(?:show-more-less-html__markup|description__text)[^"]*"[^>]*>([\s\S]*?)<\/div>/i
          );
          const candidateText = stripHtmlToReadableText(descMatch ? descMatch[1] : html);
          if (candidateText.length >= 220) {
            res.json({
              fullJd: candidateText.slice(0, 35000),
              canonicalUrl,
              enriched: true,
              source: 'linkedin_guest',
              note: 'Fetched full job description from LinkedIn public listing.',
            });
            return;
          }
        }
      } catch {
        // Fall through
      }
    }

    if (fastMode) {
      res.json({
        fullJd: safeFallback,
        canonicalUrl,
        enriched: false,
        source: 'fallback',
        note: 'Fast batch mode: evaluated using alert digest snippet.',
      });
      return;
    }

    // Step 2: Gemini URL Context extraction fallback for public job listing pages
    try {
      const ai = getAiClient();
      const interaction = await createInteractionWithFallback(
        ai,
        {
          system_instruction:
            'Extract ONLY the verbatim visible job description (role overview, responsibilities, requirements, qualifications, location/language) from the provided public job listing URL. If the page requires login, is expired, or cannot be read, reply with the single token: __UNAVAILABLE__.',
          input: `Read this job posting for "${title || ''}" at "${company || ''}" and extract the full job description text:\n${canonicalUrl}`,
          tools: [{ type: 'url_context' }],
          store: false,
        },
        [FAST_MODEL_ID, MODEL_ID]
      );

      const extracted = interaction.output_text?.trim() || '';
      if (
        extracted &&
        !extracted.includes('__UNAVAILABLE__') &&
        extracted.length >= 220
      ) {
        res.json({
          fullJd: extracted.slice(0, 35000),
          canonicalUrl,
          enriched: true,
          source: 'url_context',
          note: 'Fetched full job description from the public listing page.',
        });
        return;
      }
    } catch {
      // Fall back to alert snippet
    }

    res.json({
      fullJd: safeFallback,
      canonicalUrl,
      enriched: false,
      source: 'fallback',
      note: 'Portal blocked automated reading (login wall or bot check). Using email alert snippet—paste the full JD manually for highest accuracy.',
    });
  });

  // 4. Deterministic Two-Stage Evaluation Engine ("Let the model classify, and let code score.")
  app.post('/api/jobs/evaluate', requireFirebaseAuth, limitEvaluate, async (req: Request, res: Response) => {
    try {
      const {
        job,
        baseResume,
        candidateResumes,
        fastBatch,
        useJudge,
        jdEnriched,
        cachedRequirements,
        cachedRequirementsHash,
      } = req.body as {
        job?: JobRecord;
        baseResume?: BaseResume;
        candidateResumes?: BaseResume[];
        fastBatch?: boolean;
        useJudge?: boolean;
        jdEnriched?: boolean;
        cachedRequirements?: StoredRequirement[];
        cachedRequirementsHash?: string;
      };
      if (!job || !baseResume) {
        res.status(400).json({ error: 'Both job and region-matched baseResume are required.' });
        return;
      }
      if (!baseResume.markdownContent?.trim()) {
        res.status(400).json({ error: 'Add a base resume before evaluating this job.' });
        return;
      }
      if (job.activeRegion !== baseResume.region) {
        res.status(400).json({
          error: `Region isolation violation: job activeRegion (${job.activeRegion}) does not match baseResume (${baseResume.region}).`,
        });
        return;
      }

      const fullJdText = String(job.rawJd || '').trim().slice(0, 30_000);
      const jdHash = computeJdContentHash(fullJdText);
      const confidenceLevel = assessJdConfidence(fullJdText, jdEnriched);

      const regionGroupName = getResumeRegionGroup(baseResume);
      const regionGroupKey = regionGroupName.toLowerCase();

      // Strictly filter candidateResumes to the same regionGroup so roles never bleed across regions.
      const eligibleCandidatesMap = new Map<RegionCode, BaseResume>();
      if (Array.isArray(candidateResumes)) {
        for (const cand of candidateResumes) {
          if (
            cand &&
            typeof cand.region === 'string' &&
            typeof cand.markdownContent === 'string' &&
            cand.markdownContent.trim().length > 0 &&
            cand.sourceType !== 'seed' &&
            getResumeRegionGroup(cand).toLowerCase() === regionGroupKey
          ) {
            eligibleCandidatesMap.set(cand.region, cand);
          }
          if (eligibleCandidatesMap.size >= 6) break;
        }
      }
      if (!eligibleCandidatesMap.has(baseResume.region) && baseResume.markdownContent.trim().length > 0) {
        eligibleCandidatesMap.set(baseResume.region, baseResume);
      }
      const eligibleCandidates = Array.from(eligibleCandidatesMap.values());

      // Return "Insufficient Evidence" immediately for snippet-only JDs rather than inventing a misleading score.
      if (confidenceLevel === 'snippet_only') {
        const insufficientDet = computeDeterministicEvaluation({
          rawJd: fullJdText,
          fullResumeText: evaluationResumeText(baseResume),
          jdEnriched,
          classifiedItems: [],
          eligibilityGates: null,
        });
        res.json({
          evaluation: {
            regionUsed: baseResume.region,
            overallScore: -1,
            verdict: 'Insufficient Evidence' as const,
            oneLineSummary:
              'Job description is a short alert snippet only — paste the full JD to compute a reliable, quote-verified score.',
            seniorityAlignment: 'Not assessed (insufficient JD text).',
            evidenceMatrix: [],
            strengths: [],
            weaknessesAndRisks: [
              'Full job description could not be loaded automatically; open the job link and paste the full JD text.',
            ],
            locationAndVisaCheck: 'Not assessed (insufficient JD text).',
            modelUsed: `code:${SCORING_METHOD}`,
            scoringMethod: SCORING_METHOD,
            confidenceLevel: insufficientDet.confidenceLevel,
            eligibilityGates: insufficientDet.eligibilityGates,
            scoreBreakdown: insufficientDet.scoreBreakdown,
            atsCoverage: insufficientDet.atsCoverage,
            judgeNote: insufficientDet.calibrationNote,
          },
        });
        return;
      }

      const configs = resolveProviderConfigs(process.env);
      const available = await getAvailableCouncilModels(configs);
      const primaryChain = buildEvaluationChain(available, Boolean(fastBatch));
      if (primaryChain.length === 0) {
        const fallbackModels = getPreferredModels(Boolean(fastBatch));
        res.status(503).json({
          error: `No LLM API key configured (checked NVIDIA_API_KEY, GROQ_API_KEY, XAI_API_KEY, GEMINI_API_KEY; default ${fallbackModels[0]}).`,
        });
        return;
      }

      const validPriorities = new Set<RequirementPriority>(['must', 'nice']);
      const validCategories = new Set<RequirementCategory>([
        'skills',
        'domain',
        'seniority',
        'recency',
        'impact',
      ]);
      const validStatuses = new Set(['Strong Match', 'Partial', 'Gap']);

      // STAGE A: Extract JD requirements ONCE from the FULL JD — OR reuse cached requirements if the JD hash matches!
      // Reusing cached requirements guarantees consistent reruns and saves an LLM call per re-evaluation.
      type StageAOutput = {
        requirements: Array<{
          requirement: string;
          priority: RequirementPriority;
          category: RequirementCategory;
          match_terms?: string[];
        }>;
      };

      const canReuseCachedRequirements =
        cachedRequirementsHash === jdHash &&
        Array.isArray(cachedRequirements) &&
        cachedRequirements.length >= MIN_REQUIREMENTS_FOR_SCORE;

      let extractedRequirements: ExtractedRequirement[];
      let pinnedPrimaryTarget: ModelTarget = primaryChain[0];
      let reusedCachedReqs = false;

      if (canReuseCachedRequirements) {
        extractedRequirements = cachedRequirements
          .filter((r) => r && typeof r.requirement === 'string' && r.requirement.trim().length >= 4)
          .slice(0, 15)
          .map((r) => ({
            requirement: r.requirement.trim().slice(0, 260),
            priority: validPriorities.has(r.priority) ? r.priority : 'must',
            category: validCategories.has(r.category) ? r.category : 'skills',
            ...(Array.isArray(r.matchTerms) && r.matchTerms.length > 0
              ? { matchTerms: r.matchTerms.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 8) }
              : {}),
          }));
        reusedCachedReqs = extractedRequirements.length >= MIN_REQUIREMENTS_FOR_SCORE;
      } else {
        extractedRequirements = [];
      }

      if (!reusedCachedReqs) {
        const stageAResult = await runCouncilStructuredCall<StageAOutput>({
          configs,
          targets: primaryChain,
          timeoutMs: 26000,
          maxTokens: 2048,
          systemInstruction: `You are an expert technical recruiter extracting structured, verifiable job requirements from a full job description.
RULES:
1. Extract 5 to 15 concrete, atomic requirements directly from the job description. Do NOT invent requirements not in the JD.
2. Tag each requirement's priority strictly:
   - "must": explicitly required, core skill, mandatory years, mandatory domain, or non-negotiable qualification.
   - "nice": preferred, bonus, plus, desirable, or "nice to have".
3. Tag each requirement's category strictly:
   - "skills": technical tools, languages, frameworks, architectures, certifications.
   - "domain": industry/product domain expertise (e.g., automotive, fintech, healthcare, B2B SaaS).
   - "seniority": years of experience, leadership scope, staff/principal/manager level.
   - "recency": recent/current hands-on delivery or modern stack expectations.
   - "impact": measurable outcomes, production launches, revenue/cost/scale ownership.
4. Provide 2-5 specific "match_terms", including at least one exact skill/domain phrase from the JD where possible, plus true abbreviations or synonyms. Avoid generic words like production, experience, or platform standing alone. Use atomic requirements and distinguish AND requirements from OR alternatives. Never conflate distinct languages (e.g. never add "javascript" for "java").
5. Return ONLY valid JSON with key "requirements".`,
          prompt: `JOB TITLE: ${job.title}
COMPANY: ${job.company}
LOCATION: ${job.location}
PORTAL: ${job.portal}

FULL JOB DESCRIPTION:
${fullJdText}

Return ONLY JSON:
{
  "requirements": [
    {
      "requirement": "<concise verifiable requirement>",
      "priority": "must" | "nice",
      "category": "skills" | "domain" | "seniority" | "recency" | "impact",
      "match_terms": ["<exact skill or accepted synonym>"]
    }
  ]
}`,
          geminiSchema: {
            type: 'object',
            properties: {
              requirements: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    requirement: { type: 'string' },
                    priority: { type: 'string', enum: ['must', 'nice'] },
                    category: {
                      type: 'string',
                      enum: ['skills', 'domain', 'seniority', 'recency', 'impact'],
                    },
                    match_terms: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['requirement', 'priority', 'category'],
                },
              },
            },
            required: ['requirements'],
          },
          validate: (obj): obj is StageAOutput & Record<string, unknown> =>
            Array.isArray(obj.requirements),
        });

        extractedRequirements = stageAResult.parsed.requirements
          .filter((r) => r && typeof r.requirement === 'string' && r.requirement.trim().length >= 4)
          .slice(0, 15)
          .map((r) => ({
            requirement: r.requirement.trim().slice(0, 260),
            priority: validPriorities.has(r.priority) ? r.priority : 'must',
            category: validCategories.has(r.category) ? r.category : 'skills',
            ...(Array.isArray(r.match_terms) && r.match_terms.length > 0
              ? { matchTerms: r.match_terms.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 8) }
              : {}),
          }));
        pinnedPrimaryTarget = stageAResult.target;
      }

      const consistentChain: ModelTarget[] = [
        pinnedPrimaryTarget,
        ...primaryChain.filter(
          (t) => t.provider !== pinnedPrimaryTarget.provider || t.model !== pinnedPrimaryTarget.model
        ),
      ];

      if (extractedRequirements.length < MIN_REQUIREMENTS_FOR_SCORE) {
        const insufficientDet = computeDeterministicEvaluation({
          rawJd: fullJdText,
          fullResumeText: evaluationResumeText(baseResume),
          jdEnriched,
          classifiedItems: extractedRequirements.map((r) => ({
            ...r,
            status: 'Gap' as const,
            resume_quote: '',
            notes: 'Insufficient requirements in JD.',
          })),
          eligibilityGates: null,
        });
        res.json({
          evaluation: {
            regionUsed: baseResume.region,
            overallScore: -1,
            verdict: 'Insufficient Evidence' as const,
            oneLineSummary: `Only ${extractedRequirements.length} verifiable requirement(s) found in this JD (minimum ${MIN_REQUIREMENTS_FOR_SCORE} required for a score).`,
            seniorityAlignment: 'Not assessed (insufficient JD requirements).',
            evidenceMatrix: insufficientDet.evidenceMatrix,
            strengths: [],
            weaknessesAndRisks: [
              'JD contains fewer than 3 concrete requirements — paste the complete posting before evaluating.',
            ],
            locationAndVisaCheck: 'Not assessed.',
            modelUsed: formatModelUsed(pinnedPrimaryTarget.provider, pinnedPrimaryTarget.model),
            scoringMethod: SCORING_METHOD,
            confidenceLevel: insufficientDet.confidenceLevel,
            eligibilityGates: insufficientDet.eligibilityGates,
            scoreBreakdown: insufficientDet.scoreBreakdown,
            atsCoverage: insufficientDet.atsCoverage,
            judgeNote: insufficientDet.calibrationNote,
          },
        });
        return;
      }

      // STAGE B: Classify the EXACT SAME requirement list against the FULL text of EVERY candidate resume
      // (up to 50,000 chars — NO 2,200-char truncation!). Code verifies quotes and calculates the final score.
      type StageBOutput = {
        items: Array<{
          id: number;
          status: 'Strong Match' | 'Partial' | 'Gap';
          resume_quote: string;
          notes: string;
        }>;
        eligibility_gates: {
          workPermit: { status: 'pass' | 'fail' | 'unknown'; reason: string; quote?: string };
          location: { status: 'pass' | 'fail' | 'unknown'; reason: string; quote?: string };
          language: { status: 'pass' | 'fail' | 'unknown'; reason: string; quote?: string };
        };
        one_line_summary: string;
        seniority_alignment: string;
        strengths: string[];
        weaknesses_and_risks: string[];
        location_and_visa_check: string;
      };

      const numberedRequirementsBlock = extractedRequirements
        .map((r, idx) => `${idx + 1}. [${r.priority.toUpperCase()} | ${r.category}] ${r.requirement}${r.matchTerms?.length ? ' (terms: ' + r.matchTerms.join(', ') + ')' : ''}`)
        .join('\n');

      const evaluateCandidate = async (candidate: BaseResume) => {
        const profileLabel = getProfileDisplayLabel(candidate);
        const fullResumeText = candidate.markdownContent.slice(0, 50_000);
        const combinedResumeForVerify = evaluationResumeText(candidate);

        const stageBRes = await runCouncilStructuredCall<StageBOutput>({
          configs,
          targets: consistentChain,
          timeoutMs: 32000,
          maxTokens: 3500,
          systemInstruction: `You are a strict evidence classifier auditing ONE candidate resume ("${profileLabel}") against a fixed numbered list of job requirements.
DO NOT assign an overall score or verdict — deterministic code calculates the score from your verified quotes.
STRICT VERBATIM & RELEVANCE QUOTE RULES:
1. For EVERY requirement id 1..${extractedRequirements.length}, classify status as "Strong Match", "Partial", or "Gap".
2. If status is "Strong Match" or "Partial", "resume_quote" MUST be copied VERBATIM character-for-character from the BASE RESUME or HEADER below AND MUST explicitly contain the required skill/term (or synonym). NEVER return generic filler quotes like "for the team" or "worked on systems". Code verifies both verbatim existence AND whole-word skill relevance and automatically downgrades unrelated quotes to "Gap".
3. Short skills like "C++", "SQL", "AWS", "Go", "C", "R" are allowed verbatim if actually present as whole words (never match "Java" inside "JavaScript").
4. If no exact relevant quote exists in the resume, set status to "Gap", resume_quote to "", and include "[NEED INPUT]" in notes.
5. Assess eligibility gates by scanning the ENTIRE CANDIDATE RESUME (including Languages, Certifications, Work Authorization, Visa, Relocation, and Location sections near the bottom — NOT just the header!):
   - workPermit: "pass" (authorized or sponsorship offered), "fail" (explicitly requires permit candidate lacks / no sponsorship), or "unknown".
   - location: "pass" (matches city/country/remote), "fail" (explicitly incompatible onsite location), or "unknown".
   - language: "pass" (meets mandatory spoken language), "fail" (explicitly missing mandatory language such as fluent German/C1), or "unknown".
   Include a short verbatim "quote" copied from the full resume or JD supporting each gate status (or "" if unknown).
6. Return ONLY valid JSON matching the required keys.`,
          prompt: `TARGET JOB:
Title: ${job.title}
Company: ${job.company}
Location: ${job.location}
Portal: ${job.portal}

JOB DESCRIPTION (context for eligibility & nuance):
${fullJdText.slice(0, 16_000)}

FIXED REQUIREMENTS TO CLASSIFY (1..${extractedRequirements.length}):
${numberedRequirementsBlock}

FULL CANDIDATE BASE RESUME (${candidate.region} - ${candidate.fileName}):
Header: ${candidate.headerLine || 'not specified'}
${fullResumeText}

Return ONLY JSON:
{
  "items": [
    {
      "id": <1..${extractedRequirements.length}>,
      "status": "Strong Match" | "Partial" | "Gap",
      "resume_quote": "<exact verbatim substring containing the skill/term, or empty string for Gap>",
      "notes": "<concise note; include [NEED INPUT] when missing>"
    }
  ],
  "eligibility_gates": {
    "workPermit": { "status": "pass" | "fail" | "unknown", "reason": "<concise reason>", "quote": "<verbatim quote from full resume or JD>" },
    "location": { "status": "pass" | "fail" | "unknown", "reason": "<concise reason>", "quote": "<verbatim quote from full resume or JD>" },
    "language": { "status": "pass" | "fail" | "unknown", "reason": "<concise reason>", "quote": "<verbatim quote from full resume or JD>" }
  },
  "one_line_summary": "<candid 1-sentence fit summary>",
  "seniority_alignment": "<concise seniority alignment>",
  "strengths": ["<strength grounded in resume>"],
  "weaknesses_and_risks": ["<real gap or risk>"],
  "location_and_visa_check": "<concise combined location/permit/language check>"
}`,
          geminiSchema: {
            type: 'object',
            properties: {
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'integer', minimum: 1 },
                    status: { type: 'string', enum: ['Strong Match', 'Partial', 'Gap'] },
                    resume_quote: { type: 'string' },
                    notes: { type: 'string' },
                  },
                  required: ['id', 'status', 'resume_quote', 'notes'],
                },
              },
              eligibility_gates: {
                type: 'object',
                properties: {
                  workPermit: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['pass', 'fail', 'unknown'] },
                      reason: { type: 'string' },
                      quote: { type: 'string' },
                    },
                    required: ['status', 'reason'],
                  },
                  location: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['pass', 'fail', 'unknown'] },
                      reason: { type: 'string' },
                      quote: { type: 'string' },
                    },
                    required: ['status', 'reason'],
                  },
                  language: {
                    type: 'object',
                    properties: {
                      status: { type: 'string', enum: ['pass', 'fail', 'unknown'] },
                      reason: { type: 'string' },
                      quote: { type: 'string' },
                    },
                    required: ['status', 'reason'],
                  },
                },
                required: ['workPermit', 'location', 'language'],
              },
              one_line_summary: { type: 'string' },
              seniority_alignment: { type: 'string' },
              strengths: { type: 'array', items: { type: 'string' } },
              weaknesses_and_risks: { type: 'array', items: { type: 'string' } },
              location_and_visa_check: { type: 'string' },
            },
            required: [
              'items',
              'eligibility_gates',
              'one_line_summary',
              'seniority_alignment',
              'strengths',
              'weaknesses_and_risks',
              'location_and_visa_check',
            ],
          },
          validate: (obj): obj is StageBOutput & Record<string, unknown> =>
            hasCompleteClassification(obj.items, extractedRequirements.length) &&
            typeof obj.one_line_summary === 'string' &&
            typeof obj.eligibility_gates === 'object' &&
            obj.eligibility_gates !== null,
        });

        const byId = new Map<number, StageBOutput['items'][number]>();
        for (const it of stageBRes.parsed.items) {
          const idx = Number(it.id);
          if (Number.isInteger(idx) && idx >= 1 && idx <= extractedRequirements.length) {
            byId.set(idx, it);
          }
        }

        // The validator rejects missing, duplicate, or invalid classifications before scoring.
        const classifiedItems: ClassifiedRequirementInput[] = extractedRequirements.map((reqItem, i) => {
          const matched = byId.get(i + 1);
          const safeStatus =
            matched && validStatuses.has(matched.status)
              ? (matched.status as ClassifiedRequirementInput['status'])
              : 'Gap';
          return {
            requirement: reqItem.requirement,
            priority: reqItem.priority,
            category: reqItem.category,
            matchTerms: reqItem.matchTerms,
            status: safeStatus,
            resume_quote: matched ? String(matched.resume_quote || '') : '',
            notes: matched ? String(matched.notes || '') : '[NEED INPUT] Not returned by classifier.',
          };
        });

        const det = computeDeterministicEvaluation({
          rawJd: fullJdText,
          fullResumeText: combinedResumeForVerify,
          jdEnriched,
          classifiedItems,
          eligibilityGates: stageBRes.parsed.eligibility_gates as Partial<EligibilityGates>,
        });

        return {
          candidate,
          raw: stageBRes.parsed,
          det,
          target: stageBRes.target,
        };
      };

      // Evaluate ALL eligible resumes in the region group with bounded concurrency of 3 so every score is apples-to-apples.
      type CandidateEvalResult = Awaited<ReturnType<typeof evaluateCandidate>>;
      const candidateResults: CandidateEvalResult[] = [];
      const failedCandidates: FailedCandidateEval[] = [];
      const queue = [...eligibleCandidates];
      const concurrency = Math.min(3, queue.length);
      const workers = Array.from({ length: concurrency }, async () => {
        while (queue.length > 0) {
          const next = queue.shift();
          if (!next) break;
          try {
            const evaluated = await evaluateCandidate(next);
            candidateResults.push(evaluated);
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : String(err);
            failedCandidates.push({
              region: next.region,
              label: getResumeRoleTrack(next),
              error: errMsg.slice(0, 220),
            });
          }
        }
      });
      await Promise.all(workers);

      if (candidateResults.length === 0) {
        // Retry baseResume once directly so errors bubble clearly if provider failed.
        candidateResults.push(await evaluateCandidate(baseResume));
      }

      // Rank strictly descending by pure deterministic score (-1 last, Not eligible after eligible equal scores).
      const rankedResults = [...candidateResults].sort((a, b) => {
        const aBlocked = a.det.verdict === 'Not eligible' ? 1 : 0;
        const bBlocked = b.det.verdict === 'Not eligible' ? 1 : 0;
        if (aBlocked !== bBlocked) return aBlocked - bBlocked;
        return b.det.score - a.det.score;
      });
      const winner = job.regionOverride
        ? rankedResults.find((r) => r.candidate.region === baseResume.region)
        : rankedResults[0];
      if (!winner) {
        throw new Error('The selected resume could not be evaluated. Retry evaluation before comparing scores.');
      }

      const recommendedCandidates: RecommendedCandidateMatch[] | undefined =
        rankedResults.length >= 2
          ? rankedResults.slice(0, 10).map((r) => ({
              region: r.candidate.region,
              label: getResumeRoleTrack(r.candidate),
              score: r.det.score,
              verdict: r.det.verdict,
              oneLineReason: summarizeCalibratedFit(r.det),
            }))
          : undefined;

      const notes: string[] = [];
      if (reusedCachedReqs) {
        notes.push(`Reused ${extractedRequirements.length} cached JD requirements (identical rubric)`);
      }
      if (winner.det.calibrationNote) {
        notes.push(winner.det.calibrationNote);
      }
      const totalQuoteChecks =
        winner.det.verifiedQuotesCount +
        winner.det.unverifiedQuotesCount +
        winner.det.irrelevantQuotesCount;
      if (totalQuoteChecks > 0) {
        notes.push(`Quotes verified & relevant: ${winner.det.verifiedQuotesCount}/${totalQuoteChecks}`);
      }
      if (rankedResults.length >= 2) {
        notes.push(
          `Apples-to-apples ranking across ${rankedResults.length} resumes using identical ${extractedRequirements.length}-requirement rubric`
        );
      }
      if (failedCandidates.length > 0) {
        notes.push(
          `Warning: ${failedCandidates.length} resume(s) failed evaluation and were excluded from ranking (${failedCandidates.map((f) => f.label).join(', ')})`
        );
      }

      // STAGE C: Cross-Provider Judge now receives the FULL winning resume + FULL JD + evidence matrix.
      // It audits claim accuracy WITHOUT ever overriding or inflating the deterministic code score.
      if (useJudge && winner.det.score >= 1) {
        const judgeChain = selectCrossProviderJudgeChain(
          winner.target,
          available,
          Boolean(fastBatch)
        );
        if (judgeChain.length === 0) {
          const fallbackJudgeModels = selectJudgeModels(winner.target.model, Boolean(fastBatch));
          if (fallbackJudgeModels.length > 0 && configs.gemini) {
            judgeChain.push({ provider: 'gemini', model: fallbackJudgeModels[0] });
          }
        }
        if (judgeChain.length > 0) {
          try {
            type JudgeAudit = {
              agreement: boolean;
              disputed_indices: number[];
              judge_note: string;
            };
            const matrixForJudge = winner.det.evidenceMatrix
              .map(
                (m, idx) =>
                  `${idx + 1}. [${m.priority || 'must'}|${m.category || 'skills'}] ${m.requirement} => ${m.status} (quoteVerified=${Boolean(m.quoteVerified)}, quote="${(m.resume_evidence || '').slice(0, 220)}")`
              )
              .join('\n');

            const judgeRes = await runCouncilStructuredCall<JudgeAudit>({
              configs,
              targets: judgeChain.slice(0, 3),
              timeoutMs: 25000,
              maxTokens: 1200,
              systemInstruction: `You are an independent Hiring Auditor verifying whether EVERY quote-requirement pair in the evidence matrix genuinely proves the requirement from the FULL resume against the FULL job description.
Check specifically for:
1. Irrelevant quotes or context mismatches (e.g., generic phrases like "for the team", hobby/course mentions instead of senior work, or JavaScript cited for Java).
2. Overclaimed Strong Matches that should actually be Partial or Gap.
3. Missed hard blockers or overlooked facts in work permit, location, or language sections anywhere in the FULL resume.
Do NOT invent a new numeric score. Return ONLY valid JSON with keys: agreement, disputed_indices, judge_note.`,
              prompt: `JOB: ${job.title} @ ${job.company} (${job.location})
DETERMINISTIC SCORE: ${winner.det.score.toFixed(1)}/10 (${winner.det.verdict})

FULL JOB DESCRIPTION:
${fullJdText.slice(0, 15_000)}

FULL CANDIDATE RESUME (${winner.candidate.region} - ${winner.candidate.fileName}):
Header: ${winner.candidate.headerLine || 'not specified'}
${winner.candidate.markdownContent.slice(0, 30_000)}

EVIDENCE MATRIX TO AUDIT:
${matrixForJudge}

Return ONLY JSON:
{
  "agreement": <boolean>,
  "disputed_indices": [<1-based requirement numbers where status looks overstated or out-of-context>],
  "judge_note": "<one crisp sentence highlighting any concern or confirming alignment>"
}`,
              geminiSchema: {
                type: 'object',
                properties: {
                  agreement: { type: 'boolean' },
                  disputed_indices: { type: 'array', items: { type: 'integer' } },
                  judge_note: { type: 'string' },
                },
                required: ['agreement', 'disputed_indices', 'judge_note'],
              },
              validate: (obj): obj is JudgeAudit & Record<string, unknown> =>
                typeof obj.agreement === 'boolean' &&
                Array.isArray(obj.disputed_indices) &&
                typeof obj.judge_note === 'string',
            });

            const judgeTag = formatModelUsed(judgeRes.target.provider, judgeRes.target.model);
            const disputed = (judgeRes.parsed.disputed_indices || [])
              .filter((n) => Number.isInteger(n) && n >= 1 && n <= winner.det.evidenceMatrix.length)
              .slice(0, 10);
            if (judgeRes.parsed.agreement && disputed.length === 0) {
              notes.push(`Judge (${judgeTag}) verified full resume: ${judgeRes.parsed.judge_note.trim()}`);
            } else {
              const disputeLabel = disputed.length > 0 ? ` [#${disputed.join(', #')}]` : '';
              notes.push(
                `Judge (${judgeTag}) flagged concern${disputeLabel}: ${judgeRes.parsed.judge_note.trim()}`
              );
            }
          } catch {
            notes.push('Judge skipped (second provider unavailable or quota reached).');
          }
        }
      }

      const grounding = auditResumeGrounding({
        resumeText: `${winner.candidate.headerLine || ''}\n${winner.candidate.markdownContent || ''}`,
        oneLineSummary: winner.raw.one_line_summary,
        evidenceMatrix: winner.det.evidenceMatrix,
        region: winner.candidate.region,
      });
      if (grounding.warningNote) {
        notes.push(grounding.warningNote);
      }

      res.json({
        evaluation: {
          regionUsed: winner.candidate.region,
          overallScore: winner.det.score,
          verdict: winner.det.verdict,
          oneLineSummary: summarizeCalibratedFit(winner.det),
          seniorityAlignment: winner.det.evidenceMatrix
            .filter((m) => m.category === 'seniority')
            .map((m) => `${m.status}: ${m.requirement}`).join('; ') || 'No explicit seniority requirement in the extracted rubric.',
          evidenceMatrix: winner.det.evidenceMatrix,
          strengths: winner.det.evidenceMatrix.filter((m) => m.status === 'Strong Match').map((m) => m.requirement).slice(0, 10),
          weaknessesAndRisks: winner.det.evidenceMatrix.filter((m) => m.status !== 'Strong Match')
            .sort((a, b) => Number(b.priority === 'must') - Number(a.priority === 'must'))
            .map((m) => `${m.status}: ${m.requirement}`).slice(0, 10),
          locationAndVisaCheck: Object.entries(winner.det.eligibilityGates)
            .map(([gate, value]) => `${gate}: ${value.status} — ${value.reason}`).join('; '),
          modelUsed: formatModelUsed(winner.target.provider, winner.target.model),
          scoringMethod: SCORING_METHOD,
          confidenceLevel: winner.det.confidenceLevel,
          eligibilityGates: winner.det.eligibilityGates,
          scoreBreakdown: winner.det.scoreBreakdown,
          atsCoverage: winner.det.atsCoverage,
          extractedRequirements,
          requirementsJdHash: jdHash,
          ...(notes.length > 0 ? { judgeNote: notes.join(' | ').slice(0, 1000) } : {}),
          ...(recommendedCandidates && recommendedCandidates.length > 0
            ? { recommendedCandidates }
            : {}),
          ...(failedCandidates.length > 0 ? { failedCandidates } : {}),
        },
      });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // 5. Resume & Cover Letter Tailoring Workspace Engine
  app.post('/api/jobs/tailor', requireFirebaseAuth, limitTailor, async (req: Request, res: Response) => {
    try {
      const { job, baseResume, evaluation } = req.body as {
        job?: JobRecord;
        baseResume?: BaseResume;
        evaluation?: FitEvaluation | null;
      };
      if (!job || !baseResume) {
        res.status(400).json({ error: 'Job and region-matched baseResume are required.' });
        return;
      }
      if (job.activeRegion !== baseResume.region) {
        res.status(400).json({
          error: `Region isolation violation: job activeRegion (${job.activeRegion}) does not match baseResume (${baseResume.region}).`,
        });
        return;
      }

      const tailorProfileLabel = baseResume.label || baseResume.region;
      const ai = getAiClient();
      const systemInstruction = `You are an experienced resume editor and career coach tailoring a candidate's resume for the target role.
STRICT ANTI-HALLUCINATION RULES:
1. NEVER invent tools, certifications, metrics, team sizes, or years of experience not present in the base resume.
2. Preserve the exact profile header ("${baseResume.headerLine}") and keep tailoring strictly isolated to the "${tailorProfileLabel}" profile (do not add relocation claims or locations not present in that profile).
3. Whenever the JD asks for a metric, domain detail, or tool that is unverified or missing in the base resume, explicitly insert an inline tag formatted as [NEED INPUT: specific question or placeholder] so the human reviews it before submitting.
4. Reorder prioritized_skills from verified skills in the base resume (plus any [NEED INPUT: confirm proficiency in X] placeholders if critical to the JD).
5. Write a concise, natural cover letter / hiring manager note (under 260 words).`;

      const evalContext = evaluation
        ? `\nPRIOR FIT EVALUATION:\nScore: ${evaluation.overallScore}/10 (${evaluation.verdict})\nSummary: ${evaluation.oneLineSummary}\nGaps: ${evaluation.weaknessesAndRisks.join('; ')}`
        : '';

      const prompt = `JOB TARGET:
${job.title} at ${job.company} (${job.location}) [${job.activeRegion}]
${job.rawJd}
${evalContext}

ACTIVE BASE RESUME (${baseResume.region} - ${baseResume.fileName}):
Header: ${baseResume.headerLine}
${baseResume.markdownContent}`;

      const interaction = await createInteractionWithFallback(ai, {
        system_instruction: systemInstruction,
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              tailored_summary: { type: 'string' },
              prioritized_skills: {
                type: 'array',
                items: { type: 'string' },
              },
              rewritten_bullets: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    company_or_role: { type: 'string' },
                    original_bullet: { type: 'string' },
                    tailored_bullet: { type: 'string' },
                    rationale: { type: 'string' },
                  },
                  required: ['company_or_role', 'original_bullet', 'tailored_bullet', 'rationale'],
                },
              },
              cover_letter: { type: 'string' },
            },
            required: [
              'tailored_summary',
              'prioritized_skills',
              'rewritten_bullets',
              'cover_letter',
            ],
          },
        },
      });

      const raw = JSON.parse(extractJsonText(interaction.output_text)) as {
        tailored_summary: string;
        prioritized_skills: string[];
        rewritten_bullets: Array<{
          company_or_role: string;
          original_bullet: string;
          tailored_bullet: string;
          rationale: string;
        }>;
        cover_letter: string;
      };

      const combinedText = [
        raw.tailored_summary,
        ...(raw.prioritized_skills || []),
        ...(raw.rewritten_bullets || []).map((b) => b.tailored_bullet),
        raw.cover_letter,
      ].join('\n');

      res.json({
        variant: {
          regionUsed: baseResume.region,
          tailoredSummary: raw.tailored_summary,
          prioritizedSkills: (raw.prioritized_skills || []).slice(0, 30),
          rewrittenBullets: (raw.rewritten_bullets || []).slice(0, 12),
          coverLetter: raw.cover_letter,
          needInputCount: countNeedInputTags(combinedText),
        },
      });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // 6. Interview & Study Prep Generator (Shortlisted / Interviewing)
  app.post('/api/jobs/prep', requireFirebaseAuth, limitPrep, async (req: Request, res: Response) => {
    try {
      const { job, baseResume, evaluation } = req.body as {
        job?: JobRecord;
        baseResume?: BaseResume;
        evaluation?: FitEvaluation | null;
      };
      if (!job || !baseResume) {
        res.status(400).json({ error: 'Job and baseResume are required.' });
        return;
      }
      if (job.status !== 'Shortlisted' && job.status !== 'Interviewing') {
        res.status(400).json({
          error: 'Prep Pack generation is available once a job is Shortlisted or Interviewing.',
        });
        return;
      }

      const ai = getAiClient();
      const systemInstruction = `You are a senior Hiring Bar-Raiser preparing a candidate for the target role (${job.title} at ${job.company}).
Generate a sharp, practical interview prep pack grounded in the candidate's actual base resume and the specific JD gaps:
1. weak_topics: 2-4 concrete skill, domain, or experience gaps from the evaluation or JD, each with key concepts to study and 2-3 realistic practice questions.
2. strong_topics: 2-4 high-leverage strengths directly from the base resume to defend in depth, with defense strategy and follow-up questions a senior interviewer will ask.
3. architecture_prompt: 1 realistic role-specific case study or system-design scenario tailored to the company and JD constraints.`;

      const evalSummary = evaluation
        ? `Evaluation Weaknesses/Risks: ${evaluation.weaknessesAndRisks.join('; ')}\nStrengths: ${evaluation.strengths.join('; ')}`
        : 'No prior evaluation provided — derive gaps and wins directly from JD vs base resume.';

      const prompt = `COMPANY & ROLE:
${job.title} at ${job.company} (${job.location})
${job.rawJd}

${evalSummary}

CANDIDATE BASE RESUME (${baseResume.region}):
${baseResume.markdownContent}`;

      const interaction = await createInteractionWithFallback(ai, {
        system_instruction: systemInstruction,
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              weak_topics: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    topic: { type: 'string' },
                    gap_reason: { type: 'string' },
                    key_concepts: { type: 'array', items: { type: 'string' } },
                    practice_questions: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['topic', 'gap_reason', 'key_concepts', 'practice_questions'],
                },
              },
              strong_topics: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    topic: { type: 'string' },
                    resume_win: { type: 'string' },
                    defense_strategy: { type: 'string' },
                    deep_dive_questions: { type: 'array', items: { type: 'string' } },
                  },
                  required: ['topic', 'resume_win', 'defense_strategy', 'deep_dive_questions'],
                },
              },
              architecture_prompt: {
                type: 'object',
                properties: {
                  title: { type: 'string' },
                  scenario: { type: 'string' },
                  constraints: { type: 'array', items: { type: 'string' } },
                  evaluation_rubric: { type: 'array', items: { type: 'string' } },
                },
                required: ['title', 'scenario', 'constraints', 'evaluation_rubric'],
              },
            },
            required: ['weak_topics', 'strong_topics', 'architecture_prompt'],
          },
        },
      });

      const raw = JSON.parse(extractJsonText(interaction.output_text)) as {
        weak_topics: Array<{
          topic: string;
          gap_reason: string;
          key_concepts: string[];
          practice_questions: string[];
        }>;
        strong_topics: Array<{
          topic: string;
          resume_win: string;
          defense_strategy: string;
          deep_dive_questions: string[];
        }>;
        architecture_prompt: {
          title: string;
          scenario: string;
          constraints: string[];
          evaluation_rubric: string[];
        };
      };

      res.json({
        prepKit: {
          regionUsed: baseResume.region,
          weakTopics: (raw.weak_topics || []).slice(0, 8),
          strongTopics: (raw.strong_topics || []).slice(0, 8),
          architecturePrompt: raw.architecture_prompt,
        },
      });
    } catch (err) {
      const { status, message } = getGeminiErrorStatusAndMessage(err);
      res.status(status).json({ error: message });
    }
  });

  // Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Only start listening if dist or dev server runs directly
  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Career Command Center listening on http://localhost:${PORT}`);
  });

  // Graceful shutdown
  process.on('SIGTERM', () => {
    server.close(() => process.exit(0));
  });
}

// Keep unused fs import check clean if not needed
void fs;
startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
