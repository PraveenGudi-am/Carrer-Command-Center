import type { EvidenceMatrixItem, FitVerdict } from '../types.ts';

export type EvaluatedVerdict = Exclude<FitVerdict, 'Pending'>;
export type ScoreTone = 'neutral' | 'positive' | 'warning' | 'negative';

export const MODEL_DEEP = 'gemini-4-hydrogen';
export const MODEL_FAST = 'gemini-3.5-flash-lite';
export const MODEL_HELIUM = 'gemini-helium';

export const VERDICT_BANDS: Record<EvaluatedVerdict, { min: number; max: number }> = {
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
 * Prevents 0–100 scale clamping bugs, caps inflation against the evidence matrix,
 * and enforces strict score <-> verdict band consistency.
 */
export function reconcileEvaluationScore(input: ReconcileInput): ReconcileResult {
  const adjustments: string[] = [];
  let verdict: EvaluatedVerdict = input.verdict in VERDICT_BANDS ? input.verdict : 'Pivot Required';
  let score = Number(input.rawScore);

  if (!Number.isFinite(score) || score <= 0) {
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

  let cappedByEvidence = false;
  const matrix = Array.isArray(input.evidenceMatrix) ? input.evidenceMatrix : [];
  if (matrix.length >= 3) {
    let weightedSum = 0;
    for (const item of matrix) {
      if (item.status === 'Strong Match') weightedSum += 1.0;
      else if (item.status === 'Partial') weightedSum += 0.5;
    }
    const ratio = weightedSum / matrix.length;
    const matrixCap = round1(clamp(1.5 + ratio * 8.5, 1.0, 10.0));
    const maxAllowed = round1(Math.min(10.0, matrixCap + 1.0));
    if (score > maxAllowed) {
      adjustments.push(
        `Evidence matrix cap lowered score ${score.toFixed(1)} → ${maxAllowed.toFixed(1)} (${Math.round(ratio * 100)}% weighted match)`
      );
      score = maxAllowed;
      cappedByEvidence = true;
    }
  }

  const band = VERDICT_BANDS[verdict];
  if (score < band.min || score > band.max) {
    if (cappedByEvidence && score < band.min) {
      const nextVerdict = verdictForScore(score);
      adjustments.push(
        `Downgraded verdict ${verdict} → ${nextVerdict} to match evidence-capped score ${score.toFixed(1)}`
      );
      verdict = nextVerdict;
    } else {
      const reconciled = round1(clamp(score, band.min, band.max));
      adjustments.push(
        `Reconciled score ${score.toFixed(1)} → ${reconciled.toFixed(1)} to match verdict "${verdict}" (${band.min.toFixed(1)}–${band.max.toFixed(1)})`
      );
      score = reconciled;
    }
  }

  return {
    score,
    verdict,
    adjustments,
    calibrationNote: adjustments.join('; '),
  };
}

export function getScoreTone(score: number, verdict: FitVerdict): ScoreTone {
  if (score < 0 || verdict === 'Pending') return 'neutral';
  if (verdict === 'Strong Fit' && score >= 8.0) return 'positive';
  if (verdict === 'Pivot Required' || verdict === 'Skip') return 'negative';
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
