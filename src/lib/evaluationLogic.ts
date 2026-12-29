import type { EvidenceMatrixItem, FitVerdict } from '../types.ts';

export type EvaluatedVerdict = Exclude<FitVerdict, 'Pending'>;
export type ScoreTone = 'neutral' | 'positive' | 'warning' | 'negative';

export const MODEL_DEEP = 'gemini-4-hydrogen';
export const MODEL_FAST = 'gemini-3.5-flash-lite';
export const MODEL_HELIUM = 'gemini-helium';

export type ScoredVerdict = Exclude<EvaluatedVerdict, 'Insufficient Evidence' | 'Not eligible'>;

export const VERDICT_BANDS: Record<ScoredVerdict, { min: number; max: number }> = {
  'Strong Fit': { min: 8.0, max: 10.0 },
  Stretch: { min: 6.0, max: 7.9 },
  'Pivot Required': { min: 3.5, max: 5.9 },
  Skip: { min: 1.0, max: 3.4 },
};

export const DEFAULT_PREFILTER_KEYWORDS: string[] = [];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function verdictForScore(score: number): EvaluatedVerdict {
  if (score < 0) return 'Insufficient Evidence';
  if (score >= 8.0) return 'Strong Fit';
  if (score >= 6.0) return 'Stretch';
  if (score >= 3.5) return 'Pivot Required';
  return 'Skip';
}

export interface ReconcileInput {
  rawScore: number;
  verdict: EvaluatedVerdict;
  evidenceMatrix?: EvidenceMatrixItem[];
}

export interface ReconcileResult {
  score: number;
  verdict: EvaluatedVerdict;
  adjustments: string[];
  calibrationNote: string;
}

/**
 * Deterministic Stage-1 Judge (0 API calls).
 * Always derives the final score & verdict from weighted evidence when present
 * (must = 3, nice = 1, default equal weight 2 when untagged), caps at 5.9 if any
 * must-have requirement is a Gap, enforces the cap even for 1–2 requirements,
 * and NEVER allows the model's self-reported verdict to override evidence or missing scores.
 */
export function reconcileEvaluationScore(input: ReconcileInput): ReconcileResult {
  const adjustments: string[] = [];
  const rawVerdict: EvaluatedVerdict | null =
    input.verdict in VERDICT_BANDS ? input.verdict : null;
  let score = Number(input.rawScore);
  const missingScore = !Number.isFinite(score) || score <= 0;

  if (missingScore) {
    adjustments.push(`Missing/invalid score (${String(input.rawScore)}) defaulted to 5.0`);
    score = 5.0;
  } else if (score > 10 && score <= 100) {
    const normalized = round1(clamp(score / 10, 1.0, 10.0));
    adjustments.push(`Normalized accidental 0–100 score ${round1(score)} → ${normalized.toFixed(1)}`);
    score = normalized;
  } else if (score > 100) {
    adjustments.push(`Out-of-range score ${score} clamped to 10.0`);
    score = 10.0;
  } else {
    score = round1(clamp(score, 1.0, 10.0));
  }

  const matrix = Array.isArray(input.evidenceMatrix) ? input.evidenceMatrix : [];
  if (matrix.length > 0) {
    let weightedEarned = 0;
    let totalWeight = 0;
    let mustHaveGapCount = 0;

    for (const item of matrix) {
      const w = item.priority === 'must' ? 3 : item.priority === 'nice' ? 1 : 2;
      totalWeight += w;
      if (item.status === 'Strong Match') {
        weightedEarned += w;
      } else if (item.status === 'Partial') {
        weightedEarned += w * 0.5;
      } else if (item.priority === 'must') {
        mustHaveGapCount += 1;
      }
    }

    const ratio = totalWeight > 0 ? weightedEarned / totalWeight : 0;
    const deterministicScore = round1(clamp(1.0 + ratio * 9.0, 1.0, 10.0));
    const maxAllowed =
      mustHaveGapCount > 0 ? Math.min(5.9, deterministicScore) : deterministicScore;

    if (score !== maxAllowed) {
      const reason =
        mustHaveGapCount > 0
          ? `${mustHaveGapCount} must-have gap(s) cap score at ${maxAllowed.toFixed(1)} (${Math.round(ratio * 100)}% weighted match)`
          : `Evidence matrix set score ${score.toFixed(1)} → ${maxAllowed.toFixed(1)} (${Math.round(ratio * 100)}% weighted match)`;
      adjustments.push(reason);
      score = maxAllowed;
    }
  }

  // Always derive the verdict strictly from the calibrated score — never trust a contradictory model verdict.
  const verdict = verdictForScore(score);
  if (rawVerdict && rawVerdict !== verdict) {
    adjustments.push(
      `Derived verdict "${verdict}" from score ${score.toFixed(1)} (overrode model verdict "${rawVerdict}")`
    );
  }

  return {
    score,
    verdict,
    adjustments,
    calibrationNote: adjustments.join('; '),
  };
}

export function getScoreTone(score: number, verdict: FitVerdict): ScoreTone {
  if (score < 0 || verdict === 'Pending' || verdict === 'Insufficient Evidence') return 'neutral';
  if (verdict === 'Strong Fit' && score >= 8.0) return 'positive';
  if (verdict === 'Not eligible' || verdict === 'Pivot Required' || verdict === 'Skip') return 'negative';
  if (verdict === 'Stretch') return 'warning';
  if (score >= 6.0) return 'warning';
  return 'negative';
}

export function getPreferredModels(fastBatch: boolean): string[] {
  return fastBatch
    ? [MODEL_FAST, MODEL_HELIUM, MODEL_DEEP]
    : [MODEL_DEEP, MODEL_FAST, MODEL_HELIUM];
}

export function selectJudgeModels(primaryModel: string, fastBatch: boolean): string[] {
  const ordered = fastBatch
    ? [MODEL_DEEP, MODEL_HELIUM, MODEL_FAST]
    : [MODEL_FAST, MODEL_HELIUM, MODEL_DEEP];
  return ordered.filter((m) => m !== primaryModel);
}

export function parsePreFilterKeywords(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const cleaned = part.trim().toLowerCase().replace(/\s+/g, ' ');
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Matches skip keywords against job title only (with word boundaries) so automotive
 * JDs referencing ISO 21434 cybersecurity compliance in the body are never false-filtered.
 */
export function matchesPreFilter(title: string, keywords: string[]): string | null {
  if (!title || !Array.isArray(keywords) || keywords.length === 0) return null;
  const normalizedTitle = title.toLowerCase().replace(/\s+/g, ' ');
  for (const kw of keywords) {
    const cleaned = kw.trim().toLowerCase();
    if (!cleaned) continue;
    const regex = new RegExp(`(^|[^a-z0-9])${escapeRegExp(cleaned)}([^a-z0-9]|$)`, 'i');
    if (regex.test(normalizedTitle)) {
      return cleaned;
    }
  }
  return null;
}

export interface BatchSummaryInfo {
  evaluated: number;
  skippedFiltered: number;
  skippedEvaluated: number;
}

export function formatBatchStatusMessage(params: {
  pendingCount: number;
  scannedEmailsCount: number;
  lastBatchSummary: BatchSummaryInfo | null;
}): string {
  const { pendingCount, scannedEmailsCount, lastBatchSummary } = params;
  if (pendingCount > 0) {
    return `${pendingCount} job(s) ready to enrich and evaluate.`;
  }
  if (lastBatchSummary) {
    const parts = [`Saved & evaluated ${lastBatchSummary.evaluated} role(s)`];
    if (lastBatchSummary.skippedEvaluated > 0) {
      parts.push(`${lastBatchSummary.skippedEvaluated} already scored`);
    }
    if (lastBatchSummary.skippedFiltered > 0) {
      parts.push(`${lastBatchSummary.skippedFiltered} filtered out`);
    }
    return `${parts.join(' · ')}. View ranked results below.`;
  }
  if (scannedEmailsCount > 0) {
    return `Scanned ${scannedEmailsCount} email(s), 0 job listings extracted — try widening days or switching to "All Portals".`;
  }
  return 'Step 1: Pick days & click Scan Gmail. Step 2: Click Enrich Full JDs & Evaluate All.';
}
