import { MODEL_DEEP, MODEL_FAST, MODEL_HELIUM } from './evaluationLogic.ts';

export type LLMProvider = 'gemini' | 'nvidia' | 'groq' | 'xai';

export interface OpenAIProviderConfig {
  provider: Exclude<LLMProvider, 'gemini'>;
  envName: string;
  apiKey: string;
  baseUrl: string;
}

export interface GeminiProviderConfig {
  provider: 'gemini';
  envName: string;
  apiKey: string;
}

export interface ProviderConfigs {
  gemini: GeminiProviderConfig | null;
  nvidia: OpenAIProviderConfig | null;
  groq: OpenAIProviderConfig | null;
  xai: OpenAIProviderConfig | null;
}

export interface ModelTarget {
  provider: LLMProvider;
  model: string;
}

export interface AvailableCouncilModels {
  gemini: boolean;
  nvidia: boolean;
  groq: boolean;
  xai: boolean;
  nvidiaFastModel?: string;
  nvidiaDeepModel?: string;
  groqModel?: string;
  xaiModel?: string;
}

export const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const XAI_BASE_URL = 'https://api.x.ai/v1';

export const DEFAULT_NVIDIA_FAST_MODEL = 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';
export const DEFAULT_NVIDIA_DEEP_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b';
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b';
export const DEFAULT_XAI_MODEL = 'grok-3';

const NON_CHAT_MODEL_RE =
  /(guard|embed|retriever|rerank|whisper|tts|audio|speech|image|video|moderation|safeguard|playai|orpheus)/i;

function pickEnv(
  env: Record<string, string | undefined>,
  name: string
): { name: string; value: string } | null {
  const val = env[name]?.trim();
  return val ? { name, value: val } : null;
}

function findMatchingEnv(
  env: Record<string, string | undefined>,
  pattern: RegExp
): { name: string; value: string } | null {
  for (const key of Object.keys(env).sort()) {
    if (pattern.test(key)) {
      const val = env[key]?.trim();
      if (val) return { name: key, value: val };
    }
  }
  return null;
}

/**
 * Resolves server-side API keys cleanly for Gemini, NVIDIA NIM, Groq, and xAI Grok.
 * Dedicated GROQ_API_KEY and XAI_API_KEY take precedence over legacy GROK_API_KEY.
 */
export function resolveProviderConfigs(
  env: Record<string, string | undefined>
): ProviderConfigs {
  const geminiEntry = pickEnv(env, 'GEMINI_API_KEY');
  const nvidiaEntry =
    pickEnv(env, 'NVIDIA_API_KEY') || findMatchingEnv(env, /^(nvidia|nim).*key$/i);

  let groqEntry = pickEnv(env, 'GROQ_API_KEY');
  let xaiEntry = pickEnv(env, 'XAI_API_KEY');

  const legacyGrok = pickEnv(env, 'GROK_API_KEY');
  if (legacyGrok) {
    if (!groqEntry && legacyGrok.value.startsWith('gsk_')) {
      groqEntry = legacyGrok;
    } else if (!xaiEntry && legacyGrok.value.startsWith('xai-')) {
      xaiEntry = legacyGrok;
    }
  }

  return {
    gemini: geminiEntry
      ? { provider: 'gemini', envName: geminiEntry.name, apiKey: geminiEntry.value }
      : null,
    nvidia: nvidiaEntry
      ? {
          provider: 'nvidia',
          envName: nvidiaEntry.name,
          apiKey: nvidiaEntry.value,
          baseUrl: NVIDIA_BASE_URL,
        }
      : null,
    groq: groqEntry
      ? {
          provider: 'groq',
          envName: groqEntry.name,
          apiKey: groqEntry.value,
          baseUrl: GROQ_BASE_URL,
        }
      : null,
    xai: xaiEntry
      ? {
          provider: 'xai',
          envName: xaiEntry.name,
          apiKey: xaiEntry.value,
          baseUrl: XAI_BASE_URL,
        }
      : null,
  };
}

export function pickBestChatModel(
  provider: Exclude<LLMProvider, 'gemini'>,
  modelIds: string[],
  tier: 'fast' | 'deep' = 'deep'
): string | null {
  const chatModels = (modelIds || []).filter((id) => id && !NON_CHAT_MODEL_RE.test(id));
  if (chatModels.length === 0) return null;

  const preferred: RegExp[] =
    provider === 'nvidia'
      ? tier === 'fast'
        ? [
            /nemotron.*nano/i,
            /nemotron.*mini/i,
            /nemotron.*super/i,
            /llama.*8b.*instruct/i,
            /nemotron/i,
          ]
        : [
            /nemotron-3-ultra/i,
            /nemotron.*ultra/i,
            /nemotron.*550b/i,
            /nemotron.*49b/i,
            /nemotron.*70b/i,
            /deepseek.*r1/i,
            /deepseek/i,
            /nemotron.*nano/i,
            /nemotron/i,
          ]
      : provider === 'groq'
        ? [
            /qwen.*3\.8.*27b/i,
            /qwen.*3/i,
            /llama-3\.3-70b/i,
            /gpt-oss-120b/i,
            /llama.*70b/i,
            /qwen/i,
          ]
        : [
            /^grok-4$/i,
            /grok-4/i,
            /^grok-3$/i,
            /grok-3(?!.*mini)/i,
            /grok-3-mini/i,
            /grok-2/i,
            /grok/i,
          ];

  for (const re of preferred) {
    const match = chatModels.find((id) => re.test(id));
    if (match) return match;
  }
  return chatModels[0];
}

export function buildEvaluationChain(
  available: AvailableCouncilModels,
  fastBatch: boolean
): ModelTarget[] {
  const chain: ModelTarget[] = [];
  const nvFast = available.nvidiaFastModel || DEFAULT_NVIDIA_FAST_MODEL;
  const nvDeep = available.nvidiaDeepModel || DEFAULT_NVIDIA_DEEP_MODEL;
  const groqModel = available.groqModel || DEFAULT_GROQ_MODEL;
  const xaiModel = available.xaiModel || DEFAULT_XAI_MODEL;

  const pushUnique = (target: ModelTarget) => {
    if (!chain.some((t) => t.provider === target.provider && t.model === target.model)) {
      chain.push(target);
    }
  };

  if (fastBatch) {
    if (available.nvidia) pushUnique({ provider: 'nvidia', model: nvFast });
    if (available.groq) pushUnique({ provider: 'groq', model: groqModel });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_FAST });
    if (available.xai) pushUnique({ provider: 'xai', model: xaiModel });
    if (available.nvidia) pushUnique({ provider: 'nvidia', model: nvDeep });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_HELIUM });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_DEEP });
  } else {
    if (available.nvidia) pushUnique({ provider: 'nvidia', model: nvDeep });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_DEEP });
    if (available.xai) pushUnique({ provider: 'xai', model: xaiModel });
    if (available.groq) pushUnique({ provider: 'groq', model: groqModel });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_FAST });
    if (available.nvidia) pushUnique({ provider: 'nvidia', model: nvFast });
    if (available.gemini) pushUnique({ provider: 'gemini', model: MODEL_HELIUM });
  }

  return chain;
}

/**
 * Selects judge targets strictly preferring providers DIFFERENT from primary.provider
 * (true cross-provider Model Council). Falls back to another model on the same provider
 * only if no other provider is configured.
 */
export function selectCrossProviderJudgeChain(
  primary: ModelTarget,
  available: AvailableCouncilModels,
  fastBatch: boolean
): ModelTarget[] {
  const full = buildEvaluationChain(available, fastBatch);
  const crossProvider = full.filter((t) => t.provider !== primary.provider);
  const sameProviderOther = full.filter(
    (t) => t.provider === primary.provider && t.model !== primary.model
  );
  return [...crossProvider, ...sameProviderOther];
}

/**
 * Extracts clean JSON text even when reasoning models emit <think>...</think> blocks,
 * markdown fences, or surrounding prose.
 */
export function extractStructuredJsonText(rawText: string | undefined): string {
  const cleaned = String(rawText || '')
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Model returned an empty response.');
  }
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    return cleaned;
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

export function formatModelUsed(provider: LLMProvider, model: string): string {
  return `${provider}:${model}`.slice(0, 100);
}
