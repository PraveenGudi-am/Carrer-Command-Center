# Multi-Provider Fallback Chain & Cross-Provider Model Council Spec (SDD)

Version: 1.0
Scope: `src/lib/modelCouncil.ts`, `server.ts`, `tests/modelCouncil.test.ts`, `.env.example`.

---

## 1. Supported Providers & Secret Resolution

Keys MUST remain strictly server-side (`process.env`). Never expose key values to clients or logs.

| Provider | Accepted Env Vars | Endpoint | Auth Detection |
| --- | --- | --- | --- |
| `gemini` | `GEMINI_API_KEY` | `@google/genai` Interactions API | Any non-empty value |
| `nvidia` | `NVIDIA_API_KEY` (or `*NVIDIA*` / `*NIM*`) | `https://integrate.api.nvidia.com/v1/chat/completions` | Any non-empty value |
| `groq` | `GROQ_API_KEY`, or `GROK_API_KEY` starting with `gsk_` | `https://api.groq.com/openai/v1/chat/completions` | Prefix `gsk_` or env name matching `GROQ` |
| `xai` | `XAI_API_KEY`, or `GROK_API_KEY` starting with `xai-` | `https://api.x.ai/v1/chat/completions` | Prefix `xai-` or env name matching `XAI` |

- If a key is absent, that provider is excluded cleanly from chains with zero errors.
- If `GROK_API_KEY` is present with prefix `gsk_`, it maps to `groq`; if it has prefix `xai-`, it maps to `xai`. Dedicated `GROQ_API_KEY` / `XAI_API_KEY` always take precedence over `GROK_API_KEY`.

---

## 2. Model Selection & Chat-Model Filtering

- Dynamic `/models` discovery results are cached in memory for 10 minutes per provider.
- `pickBestChatModel(provider, modelIds)` MUST exclude non-chat / safety / embedding / media models matching:
  `guard`, `embed`, `retriever`, `rerank`, `whisper`, `tts`, `audio`, `speech`, `image`, `video`, `moderation`, `safeguard`, `playai`, `orpheus`.
- Default preferred models when available:
  - **NVIDIA Fast**: `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`
  - **NVIDIA Deep**: `nvidia/nemotron-3-ultra-550b-a55b`
  - **Groq**: preferred `qwen/qwen3.8-27b` or `llama-3.3-70b-versatile` / `openai/gpt-oss-120b`, else best filtered chat model
  - **xAI**: preferred `grok-4` / `grok-3` / `grok-2` chat model, else best filtered chat model
  - **Gemini**: `gemini-4-hydrogen` (deep), `gemini-3.5-flash-lite` (fast), `gemini-helium` (fallback, 20 req/day Free Tier)

---

## 3. Evaluation Routing Chains (`buildEvaluationChain`)

- **`fastBatch: true`** (spread load, fastest free-tier throughput, protect `gemini-helium` 20/day cap):
  1. `nvidia` fast (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`)
  2. `groq` best chat model
  3. `gemini` (`gemini-3.5-flash-lite`)
  4. `xai` best chat model
  5. `nvidia` deep (`nvidia/nemotron-3-ultra-550b-a55b`)
  6. `gemini` (`gemini-helium`)
  7. `gemini` (`gemini-4-hydrogen`)
- **`fastBatch: false`** (single-job deep review — strongest reasoning models first):
  1. `nvidia` deep (`nvidia/nemotron-3-ultra-550b-a55b`)
  2. `gemini` (`gemini-4-hydrogen`)
  3. `xai` best chat model
  4. `groq` best chat model
  5. `gemini` (`gemini-3.5-flash-lite`)
  6. `nvidia` fast (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`)
  7. `gemini` (`gemini-helium`)

On retryable failures (`401`, `402`, `404`, `429`, `500`, `502`, `503`, `504`, timeout, or malformed JSON), automatically move to the next candidate target in the chain.

---

## 4. Cross-Provider LLM-as-Judge / Model Council (`selectCrossProviderJudgeChain`)

- When `useJudge: true`, pick judge targets strictly prioritizing **providers different from `primary.provider`**.
- Within cross-provider candidates, prefer fast/high-availability reasoning models (`groq`, `nvidia`, `gemini`, `xai` excluding `primary.provider`) so audits stay snappy.
- Only fall back to a different model on the *same* provider when no other provider key is configured.
- Every primary evaluation AND judge output passes through `reconcileEvaluationScore()` (Stage-1 deterministic math judge).
- If all judge candidates fail/quota out, preserve Stage-1's calibrated score and append a clear `Judge skipped (...)` note.

---

## 5. Reasoning-Model JSON Extraction (`extractStructuredJsonText`)

- MUST handle:
  1. Raw JSON object text (`{"overall_score": 4.2, ...}`)
  2. Markdown fenced JSON (```` ```json ... ``` ````)
  3. Reasoning tags (`<think>...</think>`) emitted by Nemotron/Qwen reasoning models before JSON output
  4. Leading/trailing prose around a JSON object (`{ ... }`)

---

## 6. Model Audit Format (`formatModelUsed`)

- Returned and persisted as `${provider}:${modelId}` (max 100 chars to satisfy `firestore.rules`).

---

## 7. Acceptance Criteria

- [ ] `resolveProviderConfigs` correctly separates `NVIDIA_API_KEY`, `GROQ_API_KEY`, `XAI_API_KEY`, and prefix-based `GROK_API_KEY` (`gsk_` vs `xai-`).
- [ ] `buildEvaluationChain` skips unconfigured providers, puts `nvidia` fast + `groq` + `gemini-3.5-flash-lite` ahead of `gemini-helium` in fast batch mode, and puts `nvidia` deep + `gemini-4-hydrogen` first in deep mode.
- [ ] `selectCrossProviderJudgeChain` ALWAYS orders other providers ahead of the primary provider.
- [ ] `pickBestChatModel` excludes guard/embed/retriever/whisper/image/audio models.
- [ ] `extractStructuredJsonText` strips `<think>...</think>` blocks and markdown fences cleanly.
- [ ] `formatModelUsed` never exceeds 100 characters.
- [ ] `/api/providers/verify` independently probes `nvidia`, `groq`, and `xai` (without exposing key values).
- [ ] Live `/api/jobs/evaluate` succeeds end-to-end returning calibrated `1–10` score, `provider:model` in `modelUsed`, and cross-provider judge note when `useJudge: true`.
