import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEvaluationChain,
  extractStructuredJsonText,
  formatModelUsed,
  pickBestChatModel,
  resolveProviderConfigs,
  selectCrossProviderJudgeChain,
} from '../src/lib/modelCouncil.ts';

describe('resolveProviderConfigs', () => {
  it('detects dedicated GEMINI, NVIDIA, GROQ, and XAI env vars', () => {
    const cfg = resolveProviderConfigs({
      GEMINI_API_KEY: 'gem-123',
      NVIDIA_API_KEY: 'nvapi-123',
      GROQ_API_KEY: 'gsk_123',
      XAI_API_KEY: 'xai-123',
    });
    assert.equal(cfg.gemini?.apiKey, 'gem-123');
    assert.equal(cfg.nvidia?.apiKey, 'nvapi-123');
    assert.equal(cfg.groq?.apiKey, 'gsk_123');
    assert.equal(cfg.xai?.apiKey, 'xai-123');
  });

  it('classifies legacy GROK_API_KEY by key prefix without overriding dedicated keys', () => {
    const groqOnly = resolveProviderConfigs({ GROK_API_KEY: 'gsk_legacy' });
    assert.equal(groqOnly.groq?.apiKey, 'gsk_legacy');
    assert.equal(groqOnly.xai, null);

    const xaiOnly = resolveProviderConfigs({ GROK_API_KEY: 'xai-legacy' });
    assert.equal(xaiOnly.xai?.apiKey, 'xai-legacy');
    assert.equal(xaiOnly.groq, null);

    const both = resolveProviderConfigs({
      GROQ_API_KEY: 'gsk_dedicated',
      XAI_API_KEY: 'xai-dedicated',
      GROK_API_KEY: 'gsk_old',
    });
    assert.equal(both.groq?.apiKey, 'gsk_dedicated');
    assert.equal(both.xai?.apiKey, 'xai-dedicated');
  });

  it('ignores blank or whitespace-only keys', () => {
    const cfg = resolveProviderConfigs({
      NVIDIA_API_KEY: '   ',
      GROQ_API_KEY: '',
    });
    assert.equal(cfg.nvidia, null);
    assert.equal(cfg.groq, null);
    assert.equal(cfg.xai, null);
    assert.equal(cfg.gemini, null);
  });
});

describe('pickBestChatModel', () => {
  it('excludes guard, embed, retriever, whisper, and media models', () => {
    const model = pickBestChatModel('nvidia', [
      'nvidia/llama-3.1-nemoguard-8b-topic-control',
      'nvidia/llama-3.2-nemoretriever-1b-vlm-embed-v1',
      'nvidia/llama-3.1-nemotron-safety-guard-8b-v3',
      'nvidia/nemotron-3-ultra-550b-a55b',
    ]);
    assert.equal(model, 'nvidia/nemotron-3-ultra-550b-a55b');
  });

  it('prefers qwen3.8-27b on Groq and skips prompt-guard / whisper', () => {
    const model = pickBestChatModel('groq', [
      'meta-llama/llama-prompt-guard-2-86m',
      'whisper-large-v3',
      'qwen/qwen3.8-27b',
    ]);
    assert.equal(model, 'qwen/qwen3.8-27b');
  });

  it('prefers latest grok chat model on xAI and skips image/embed', () => {
    const model = pickBestChatModel('xai', [
      'grok-2-image-1212',
      'grok-3-mini-fast',
      'grok-4',
    ]);
    assert.equal(model, 'grok-4');
  });

  it('returns null when only non-chat models exist', () => {
    const model = pickBestChatModel('groq', ['whisper-large-v3', 'meta-llama/llama-prompt-guard-2-22m']);
    assert.equal(model, null);
  });
});

describe('buildEvaluationChain', () => {
  const allAvailable = {
    gemini: true,
    nvidia: true,
    groq: true,
    xai: true,
    nvidiaFastModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    nvidiaDeepModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    groqModel: 'qwen/qwen3.8-27b',
    xaiModel: 'grok-4',
  };

  it('fastBatch puts nvidia fast + groq + gemini flash-lite ahead of gemini-helium', () => {
    const chain = buildEvaluationChain(allAvailable, true);
    assert.equal(chain[0].provider, 'nvidia');
    assert.equal(chain[0].model, 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning');
    assert.equal(chain[1].provider, 'groq');
    assert.equal(chain[2].provider, 'gemini');
    assert.equal(chain[2].model, 'gemini-3.5-flash-lite');
    const heliumIdx = chain.findIndex((t) => t.model === 'gemini-helium');
    assert.ok(heliumIdx >= 4, `Expected gemini-helium later in chain, got index ${heliumIdx}`);
  });

  it('deep review puts nvidia deep and gemini-4-hydrogen first', () => {
    const chain = buildEvaluationChain(allAvailable, false);
    assert.equal(chain[0].provider, 'nvidia');
    assert.equal(chain[0].model, 'nvidia/nemotron-3-ultra-550b-a55b');
    assert.equal(chain[1].provider, 'gemini');
    assert.equal(chain[1].model, 'gemini-4-hydrogen');
  });

  it('omits unconfigured providers cleanly', () => {
    const chain = buildEvaluationChain(
      { gemini: true, nvidia: false, groq: true, xai: false, groqModel: 'qwen/qwen3.8-27b' },
      true
    );
    assert.ok(chain.every((t) => t.provider === 'gemini' || t.provider === 'groq'));
    assert.equal(chain[0].provider, 'groq');
  });
});

describe('selectCrossProviderJudgeChain', () => {
  const allAvailable = {
    gemini: true,
    nvidia: true,
    groq: true,
    xai: true,
    nvidiaFastModel: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
    nvidiaDeepModel: 'nvidia/nemotron-3-ultra-550b-a55b',
    groqModel: 'qwen/qwen3.8-27b',
    xaiModel: 'grok-4',
  };

  it('strictly prioritizes DIFFERENT providers before same-provider fallback', () => {
    const judges = selectCrossProviderJudgeChain(
      { provider: 'nvidia', model: 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning' },
      allAvailable,
      true
    );
    assert.ok(judges.length >= 3);
    assert.notEqual(judges[0].provider, 'nvidia');
    assert.ok(judges.slice(0, 3).every((t) => t.provider !== 'nvidia'));
  });

  it('falls back to a different model on the same provider when only 1 provider is configured', () => {
    const judges = selectCrossProviderJudgeChain(
      { provider: 'gemini', model: 'gemini-3.5-flash-lite' },
      { gemini: true, nvidia: false, groq: false, xai: false },
      true
    );
    assert.ok(judges.length >= 1);
    assert.ok(judges.every((t) => t.model !== 'gemini-3.5-flash-lite'));
  });
});

describe('extractStructuredJsonText', () => {
  it('strips <think>...</think> blocks emitted by reasoning models', () => {
    const raw = `<think>Let me compare C++20 and Java AWS...</think>\n{"overall_score": 3.4, "verdict": "Skip"}`;
    const parsed = JSON.parse(extractStructuredJsonText(raw)) as { overall_score: number; verdict: string };
    assert.equal(parsed.overall_score, 3.4);
    assert.equal(parsed.verdict, 'Skip');
  });

  it('strips markdown json fences and surrounding prose', () => {
    const raw = `Here is the evaluation:\n\`\`\`json\n{"overall_score": 8.2, "verdict": "Strong Fit"}\n\`\`\`\nDone.`;
    const parsed = JSON.parse(extractStructuredJsonText(raw)) as { overall_score: number; verdict: string };
    assert.equal(parsed.overall_score, 8.2);
    assert.equal(parsed.verdict, 'Strong Fit');
  });
});

describe('formatModelUsed', () => {
  it('formats provider:model and truncates safely to <= 100 chars for Firestore rules', () => {
    assert.equal(formatModelUsed('groq', 'qwen/qwen3.8-27b'), 'groq:qwen/qwen3.8-27b');
    const long = formatModelUsed('nvidia', 'a'.repeat(150));
    assert.equal(long.length, 100);
    assert.ok(long.startsWith('nvidia:'));
  });
});
