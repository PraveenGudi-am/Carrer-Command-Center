# Evaluation Engine, Badge, Model Routing & Pre-Filter Specification (SDD)

> The active applicant-facing v3 scoring and freshness contract is documented in [Applicant scoring](APPLICANT_SCORING.md). Legacy score-reconciliation and recommendation examples below are historical where they differ.

Version: 1.0
Scope: Career Command Center — `/api/jobs/evaluate`, `src/lib/evaluationLogic.ts`, `src/components/StatusVisuals.tsx`, `src/components/IngestionHubView.tsx`, `src/App.tsx`, `src/lib/firestoreStore.ts`, `firestore.rules`.

---

## 1. Scoring Scale & Rubric (Strict 1.0–10.0)

Every fit evaluation MUST return `overall_score` on a **1.0 to 10.0** scale (1 decimal precision) aligned strictly to these bands:

| Verdict | Score Band | Meaning |
| --- | --- | --- |
| `Strong Fit` | `8.0 – 10.0` | Direct domain, stack, seniority, and location alignment. Reserve `9.5–10.0` only for near-exact JD matches written for this exact profile. |
| `Stretch` | `6.0 – 7.9` | Core fundamentals align, with 1–2 notable transferable gaps or domain differences. |
| `Pivot Required` | `3.5 – 5.9` | Strong seniority/engineering base, but a major domain/stack mismatch (e.g., Automotive Embedded AI vs Enterprise Java/Cloud/SAP). |
| `Skip` | `1.0 – 3.4` | Unrelated domain or hard missing must-haves (e.g., SOC/SIEM/SOAR security operations, HR, finance). |

JSON Schema MUST specify `minimum: 1` and `maximum: 10` on `overall_score` with an explicit rubric description.

---

## 2. Deterministic Stage-1 Judge (`reconcileEvaluationScore`)

Runs on **every** evaluation with **0 API calls**. Pure, deterministic, unit-tested function in `src/lib/evaluationLogic.ts`:

1. **Scale normalization**:
   - If `rawScore` is non-finite or `<= 0`, default to `5.0` before band reconciliation (flagged in `adjustments`).
   - If `rawScore > 10` and `rawScore <= 100`, assume accidental `0–100` scale and divide by `10` (e.g., `45` → `4.5`, `100` → `10.0`), recording the adjustment.
   - If `rawScore > 100`, clamp to `10.0` (recording the adjustment).
2. **Evidence-matrix ceiling (anti-inflation guard)**:
   - When `evidenceMatrix.length >= 3`, compute weighted match ratio:
     - `Strong Match` = `1.0`
     - `Partial` = `0.5`
     - `Gap` = `0.0`
     - `matrixRatio = sum / evidenceMatrix.length`
   - `matrixCap = clamp(1.0, 10.0, round1(1.5 + matrixRatio * 8.5))`
   - Allow up to `+1.0` above `matrixCap` for transferable principal-level leadership; if `score > matrixCap + 1.0`, cap to `round1(matrixCap + 1.0)` and record the adjustment.
3. **Verdict ↔ Score consistency invariant**:
   - `overallScore` MUST fall inside the active `verdict` band:
     - `Strong Fit`: `[8.0, 10.0]`
     - `Stretch`: `[6.0, 7.9]`
     - `Pivot Required`: `[3.5, 5.9]`
     - `Skip`: `[1.0, 3.4]`
   - If `rawScore` was valid and `<= 10` but falls outside the verdict band (e.g., model returned `10.0` with `Pivot Required`), clamp the score into the verdict band (`10.0` + `Pivot Required` → `5.9`) and record the adjustment.
   - Exception: if `matrixCap + 1.0` pulled the score BELOW the original verdict's band minimum (meaning the evidence matrix itself contradicts an overly rosy verdict like `Strong Fit`), downgrade the `verdict` to match the evidence-capped score instead of artificially raising the score!
4. **Transparency**:
   - Returns `{ score, verdict, adjustments: string[], calibrationNote: string }`.
   - Zero silent mutations: every normalization/cap/reconciliation is logged in `calibrationNote`.

---

## 3. Optional Stage-2 LLM-as-Judge (Second Opinion)

- Controlled by `useJudge?: boolean` in `POST /api/jobs/evaluate` (UI toggle in Ingestion Hub, default **OFF** for fast bulk batches to conserve Free Tier quota; available for high-stakes runs and single-job review).
- Selects a **distinct** judge model excluding `primaryModel` from the available model list.
- Audits `{ job, baseResume, primaryEvaluation, primaryModel }` and returns `{ adjusted_score, adjusted_verdict, agreement, judge_note }`.
- Judge output is **also** passed through `reconcileEvaluationScore()` so the judge can never violate invariants.
- **Graceful degradation**: If the judge model hits `429`/`503`/quota error or times out, do **not** fail the request; preserve Stage-1's calibrated evaluation and set `judgeNote` explaining that Stage-2 was skipped due to quota/availability.

---

## 4. Model Routing Order (Quota-Aware)

| Mode | Order | Rationale |
| --- | --- | --- |
| `fastBatch: true` | `['gemini-3.5-flash-lite', 'gemini-helium', 'gemini-4-hydrogen']` | Avoids exhausting `gemini-helium`'s 20 req/day Free Tier limit on batch runs. |
| `fastBatch: false` (deep review) | `['gemini-4-hydrogen', 'gemini-3.5-flash-lite', 'gemini-helium']` | Best reasoning model first for shortlisted/single-job review. |

- `selectJudgeModels(primaryModel, fastBatch)` returns all configured models excluding `primaryModel`.
- Response returns `modelUsed` (the exact model that answered) and optional `judgeNote` (combining Stage-1 calibration and Stage-2 judge outcome).
- Stored as **optional** fields on Firestore `evaluations` documents (backward-compatible with existing documents; never added to `hasAll` in `firestore.rules`).

---

## 5. Badge Color Contract (`getScoreTone` / `ScoreTag`)

| Condition | Visual Tone | Rule |
| --- | --- | --- |
| `score < 0` or `verdict === 'Pending'` | `neutral` (slate) | Unevaluated |
| `verdict === 'Strong Fit' && score >= 8` | `positive` (emerald/green) | Only genuine Strong Fit roles |
| `verdict === 'Stretch'` or (`verdict !== 'Pivot Required' && verdict !== 'Skip' && score >= 6`) | `warning` (amber) | Worth reviewing with positioning |
| `verdict === 'Pivot Required'` or `verdict === 'Skip'` or `score < 6` | `negative` (rose/red) | Never green or amber |

---

## 6. Title Pre-Filter Contract (`matchesPreFilter`)

- Configurable comma/newline-separated keyword list persisted in `localStorage` (`ccc_prefilter_keywords_v2`) + enabled toggle (`ccc_prefilter_enabled_v1`, default `true`).
- Default list (editable): `cybersecurity, soc, siem, soar, sap, abap, fico, m365 copilot, salesforce, workday, hr manager, talent acquisition, accountant, finance manager`.
- Matches **case-insensitively with word boundaries** against the **job title only** (to avoid false-positives on automotive JDs that mention ISO 21434 cybersecurity requirements inside the body text).
- Filtered candidates are NOT silently deleted: they appear in a collapsible `"Filtered by Pre-Filter (N)"` panel with a one-click **Restore** button per role and **Restore All**.

---

## 7. Post-Batch UI Status & Re-Evaluate Contract

- Track `lastBatchSummary` in `IngestionHubView.tsx` so after `parsedEmailCandidates` is cleared following a completed batch, the status banner reports `"Saved & evaluated N role(s)..."` instead of `"Scanned X email(s), 0 job listings extracted"`.
- Provide a **Re-evaluate All Saved (N)** button on the **Saved & Ranked Fit Evaluations** section so previously saved rows (such as old clamped `10.0/10` records) can be re-scored cleanly using the updated rubric (`skipEvaluated: false`).

---

## 8. Acceptance Criteria (All Must Pass in TDD + Live Verification)

- [ ] `overallScore: 45` + `verdict: 'Pivot Required'` → `4.5`, `Pivot Required`, adjustment logged.
- [ ] `overallScore: 10` + `verdict: 'Pivot Required'` → `<= 5.9`, `Pivot Required`, adjustment logged.
- [ ] `overallScore: 9.2` + `verdict: 'Strong Fit'` + 6/8 `Gap`, 2/8 `Partial` → score capped down and verdict downgraded to match evidence matrix.
- [ ] `ScoreTag` renders `negative` (rose) for `10.0/10 · Pivot Required` — never emerald/green.
- [ ] `matchesPreFilter('Cybersecurity Architect', ...)` matches; `matchesPreFilter('ADAS Perception Architect', ...)` does NOT match even if the JD mentions `ISO 21434 cybersecurity`.
- [ ] `getPreferredModels(true)` starts with `gemini-3.5-flash-lite`; `selectJudgeModels('gemini-3.5-flash-lite', true)` excludes `gemini-3.5-flash-lite`.
- [ ] Live `POST /api/jobs/evaluate` returns `overallScore` between `1.0` and `5.9` (not `10`) for an Enterprise Java/AWS mismatch role, plus `modelUsed`.
- [ ] `firestore.rules` passes ESLint with 0 errors and deploys cleanly.
