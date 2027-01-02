# Hiring Manager Verdict & Recommendation Column Specification (SDD)

> The active applicant-facing v3 scoring and freshness contract is documented in [Applicant scoring](APPLICANT_SCORING.md). Legacy score-reconciliation and recommendation examples below are historical where they differ.

Version: 1.0
Scope: `src/lib/verdictDetails.ts`, `src/components/StatusVisuals.tsx`, `src/components/IngestionHubView.tsx`, `src/components/PipelineView.tsx`, `src/App.tsx`, `tests/verdictDetails.test.ts`.

---

## 1. Decision Column Contract (`ApplicationDecision`)

Allowed cell values (strictly one word displayed inside the Recommendation column):
- `Apply` — Strong alignment; apply immediately with minimal tweaks.
- `Consider` — Promising fit; apply after targeted learning or light resume tailoring.
- `Skip` — Low alignment; too far outside your core profile to justify the effort.

Exact deterministic mapping (`deriveApplicationDecision`):
1. If `score < 0` or `verdict === 'Pending'`, return `null` (unevaluated).
2. If `verdict === 'Skip'` or `score < 5.0`, return `'Skip'`.
3. If `verdict === 'Strong Fit'` and `score >= 7.5`, return `'Apply'`.
4. If `verdict === 'Stretch'` and `score >= 5.5`, return `'Consider'`.
5. If `verdict === 'Pivot Required'`:
   - Return `'Consider'` ONLY when `score >= 5.0` AND the evidence matrix shows at least 50% `Strong Match` or `Partial` coverage (meaning a targeted pivot is realistic).
   - Otherwise return `'Skip'`.
6. Fallback: `score >= 8.0` -> `'Apply'`, `score >= 5.5` -> `'Consider'`, else `'Skip'`.

No Firestore schema change is required — every existing saved evaluation computes this reliably from its persisted fields.

---

## 2. Structured Hiring Manager Verdict Contract (`buildVerdictDetails`)

Returns:
- `decision`: `'Apply' | 'Consider' | 'Skip'`
- `decisionTooltip`: crisp explanation shown on hover over the single-word Recommendation badge.
- `strengths`: up to 3 concise strings (prefers `evaluation.strengths`; falls back to `Strong Match` matrix rows).
- `gaps`: up to 3 concise strings (prefers `evaluation.weaknessesAndRisks`; falls back to `Gap` then `Partial` matrix rows).
- `quickImprovement`: concise actionable sentence answering *"What small step improves my chances?"* without fabricating unverified skills.
- `worthIt`: direct answer to *"Is this worth pursuing for my profile?"* tailored to `Apply`, `Consider`, or `Skip`.

---

## 3. UI & Export Requirements

- **Ingestion Hub Ranked Table**:
  - New **Recommendation** column showing strictly **`Apply`**, **`Consider`**, or **`Skip`** (color-coded emerald / amber / rose, tooltip explains the decision).
  - Upgraded **Hiring Manager Verdict** cell showing: summary sentence, **Strengths**, **Gaps**, **Quick Win**, **Worth It**, plus any model/calibration/grounding note.
  - CSV export includes `Recommendation`, `Strengths`, `Gaps`, `Quick Win`, and `Worth It`.
- **Pipeline Workspace (Fit Evaluation tab)**:
  - Shows the **Recommendation** badge right next to the Hiring Manager Verdict header.
  - Shows **Quick Win** and **Worth It?** summary cards alongside **Strengths** and **Gaps** (preserving the full Requirement Evidence Matrix below).

---

## 4. Acceptance Criteria

- [ ] Recommendation column displays ONLY `Apply`, `Consider`, or `Skip`.
- [ ] `Pivot Required` with `score = 10.0` (edge case) never becomes `Apply`.
- [ ] Honest `Strong Fit` (`8.5+`) becomes `Apply`.
- [ ] `Stretch` (`6.5`) becomes `Consider`.
- [ ] `Skip` (`2.5`) becomes `Skip`.
- [ ] `buildVerdictDetails` cleanly populates `strengths`, `gaps`, `quickImprovement`, and `worthIt` even when `strengths`/`weaknessesAndRisks` are empty and only `evidenceMatrix` exists.
- [ ] Verified across two full test runs before completion.
