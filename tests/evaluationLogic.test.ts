import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_PREFILTER_KEYWORDS,
  VERDICT_BANDS,
  formatBatchStatusMessage,
  getPreferredModels,
  getScoreTone,
  matchesPreFilter,
  parsePreFilterKeywords,
  reconcileEvaluationScore,
  selectJudgeModels,
  verdictForScore,
} from '../src/lib/evaluationLogic.ts';
import type { EvidenceMatrixItem } from '../src/types.ts';

function makeMatrix(statuses: Array<EvidenceMatrixItem['status']>): EvidenceMatrixItem[] {
  return statuses.map((status, i) => ({
    requirement: `Req ${i + 1}`,
    status,
    resume_evidence: status === 'Gap' ? '' : 'Verified in base resume',
    notes: status === 'Gap' ? '[NEED INPUT]' : 'Matched',
  }));
}

describe('VERDICT_BANDS & verdictForScore', () => {
  it('maps exact boundary scores to the spec verdicts', () => {
    assert.equal(verdictForScore(1.0), 'Skip');
    assert.equal(verdictForScore(3.4), 'Skip');
    assert.equal(verdictForScore(3.5), 'Pivot Required');
    assert.equal(verdictForScore(5.9), 'Pivot Required');
    assert.equal(verdictForScore(6.0), 'Stretch');
    assert.equal(verdictForScore(7.9), 'Stretch');
    assert.equal(verdictForScore(8.0), 'Strong Fit');
    assert.equal(verdictForScore(10.0), 'Strong Fit');
  });

  it('defines non-overlapping bands covering 1.0–10.0', () => {
    assert.deepEqual(VERDICT_BANDS['Strong Fit'], { min: 8.0, max: 10.0 });
    assert.deepEqual(VERDICT_BANDS.Stretch, { min: 6.0, max: 7.9 });
    assert.deepEqual(VERDICT_BANDS['Pivot Required'], { min: 3.5, max: 5.9 });
    assert.deepEqual(VERDICT_BANDS.Skip, { min: 1.0, max: 3.4 });
  });
});

describe('reconcileEvaluationScore (Strict Deterministic Evidence Engine)', () => {
  it('fixes bug #1: 2 requirements, both gaps, model says 9 -> returns 1.0 Skip', () => {
    const res = reconcileEvaluationScore({
      rawScore: 9,
      verdict: 'Strong Fit',
      evidenceMatrix: makeMatrix(['Gap', 'Gap']),
    });
    assert.equal(res.score, 1.0);
    assert.equal(res.verdict, 'Skip');
    assert.ok(res.adjustments.length > 0);
  });

  it('fixes bug #2: 6 matches + 2 must-have gaps, model says 9 -> caps <= 5.9 Pivot Required', () => {
    const matrix: EvidenceMatrixItem[] = [
      ...makeMatrix(['Strong Match', 'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match']).map(
        (m) => ({ ...m, priority: 'must' as const })
      ),
      ...makeMatrix(['Gap', 'Gap']).map((m) => ({ ...m, priority: 'must' as const })),
    ];
    const res = reconcileEvaluationScore({
      rawScore: 9,
      verdict: 'Strong Fit',
      evidenceMatrix: matrix,
    });
    assert.ok(res.score <= 5.9, `Expected <= 5.9, got ${res.score}`);
    assert.equal(res.verdict, 'Pivot Required');
    assert.ok(res.adjustments.some((a) => a.toLowerCase().includes('must-have')));
  });

  it('fixes bug #3: missing score with verdict "Strong Fit" -> defaults 5.0 Pivot Required', () => {
    const res = reconcileEvaluationScore({
      rawScore: Number.NaN,
      verdict: 'Strong Fit',
      evidenceMatrix: [],
    });
    assert.equal(res.score, 5.0);
    assert.equal(res.verdict, 'Pivot Required');
    assert.ok(res.adjustments.length > 0);
  });

  it('fixes bug #4: all 8 matched, model verdict "Skip", score 9.5 -> returns 10.0 Strong Fit', () => {
    const res = reconcileEvaluationScore({
      rawScore: 9.5,
      verdict: 'Skip',
      evidenceMatrix: makeMatrix([
        'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match',
        'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match',
      ]),
    });
    assert.equal(res.score, 10.0);
    assert.equal(res.verdict, 'Strong Fit');
    assert.ok(res.adjustments.some((a) => a.includes('overrode model verdict')));
  });

  it('normalizes accidental 0–100 scale and sets score deterministically from evidence', () => {
    // 1 Strong + 1 Partial + 4 Gap = ratio 1.5/6 = 0.25 -> 1 + 9*0.25 = 3.25 -> 3.3 Skip
    const res = reconcileEvaluationScore({
      rawScore: 45,
      verdict: 'Pivot Required',
      evidenceMatrix: makeMatrix(['Strong Match', 'Partial', 'Gap', 'Gap', 'Gap', 'Gap']),
    });
    assert.equal(res.score, 3.3);
    assert.equal(res.verdict, 'Skip');
    assert.ok(res.adjustments.some((a) => a.includes('0–100')));
  });

  it('computes exact deterministic score for Strong Fit evidence matrix', () => {
    // 5 Strong + 1 Partial = ratio 5.5/6 = 0.9167 -> 1 + 9*0.9167 = 9.25 -> 9.3 Strong Fit
    const res = reconcileEvaluationScore({
      rawScore: 9.3,
      verdict: 'Strong Fit',
      evidenceMatrix: makeMatrix([
        'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match', 'Strong Match', 'Partial',
      ]),
    });
    assert.equal(res.score, 9.3);
    assert.equal(res.verdict, 'Strong Fit');
    assert.equal(res.adjustments.length, 0);
    assert.equal(res.calibrationNote, '');
  });

  it('handles NaN / missing / 0 rawScore safely without crashing', () => {
    const res = reconcileEvaluationScore({
      rawScore: Number.NaN,
      verdict: 'Pivot Required',
      evidenceMatrix: [],
    });
    assert.equal(res.score, 5.0);
    assert.equal(res.verdict, 'Pivot Required');
    assert.ok(res.adjustments.length > 0);
  });

  it('clamps out-of-range >100 score to 10.0 before deterministic evidence check', () => {
    const res = reconcileEvaluationScore({
      rawScore: 150,
      verdict: 'Strong Fit',
      evidenceMatrix: makeMatrix(['Strong Match', 'Strong Match', 'Strong Match']),
    });
    assert.equal(res.score, 10.0);
    assert.ok(res.adjustments.length > 0);
  });
});

describe('getScoreTone (Badge Color Contract)', () => {
  it('returns neutral for unevaluated jobs', () => {
    assert.equal(getScoreTone(-1, 'Pending'), 'neutral');
    assert.equal(getScoreTone(8.5, 'Pending'), 'neutral');
  });

  it('returns positive ONLY for Strong Fit with score >= 8', () => {
    assert.equal(getScoreTone(8.0, 'Strong Fit'), 'positive');
    assert.equal(getScoreTone(9.2, 'Strong Fit'), 'positive');
  });

  it('NEVER returns positive (green) for Pivot Required, Skip, or Stretch even if score is 10', () => {
    assert.equal(getScoreTone(10.0, 'Pivot Required'), 'negative');
    assert.equal(getScoreTone(10.0, 'Skip'), 'negative');
    assert.equal(getScoreTone(10.0, 'Stretch'), 'warning');
  });

  it('maps normal Stretch to warning and low score to negative', () => {
    assert.equal(getScoreTone(7.2, 'Stretch'), 'warning');
    assert.equal(getScoreTone(5.5, 'Pivot Required'), 'negative');
    assert.equal(getScoreTone(2.8, 'Skip'), 'negative');
  });
});

describe('Model Routing & Judge Selection', () => {
  it('routes fastBatch starting with gemini-3.5-flash-lite to protect helium 20/day cap', () => {
    const models = getPreferredModels(true);
    assert.equal(models[0], 'gemini-3.5-flash-lite');
    assert.ok(models.includes('gemini-helium'));
    assert.ok(models.includes('gemini-4-hydrogen'));
  });

  it('routes deep review starting with gemini-4-hydrogen', () => {
    const models = getPreferredModels(false);
    assert.equal(models[0], 'gemini-4-hydrogen');
    assert.equal(models[1], 'gemini-3.5-flash-lite');
  });

  it('selects judge models strictly excluding the primary model', () => {
    const judgeModels = selectJudgeModels('gemini-3.5-flash-lite', true);
    assert.ok(judgeModels.length >= 1);
    assert.ok(!judgeModels.includes('gemini-3.5-flash-lite'));
  });
});

describe('Pre-Filter Keyword Matching (Title Only)', () => {
  it('parses comma and newline lists cleanly with trimming and deduplication', () => {
    const parsed = parsePreFilterKeywords('SOC, cybersecurity\nsap, SOC,  m365 copilot  ');
    assert.deepEqual(parsed, ['soc', 'cybersecurity', 'sap', 'm365 copilot']);
  });

  it('ships an empty generic DEFAULT_PREFILTER_KEYWORDS list (populated per user or via AI suggestions)', () => {
    assert.deepEqual(DEFAULT_PREFILTER_KEYWORDS, []);
  });

  it('matches user-supplied keywords case-insensitively with word boundaries', () => {
    const kws = parsePreFilterKeywords(
      'cybersecurity, soc, m365 copilot, sap, abap, fico, salesforce, workday, accountant, finance manager'
    );
    assert.equal(matchesPreFilter('Cybersecurity Architect', kws), 'cybersecurity');
    assert.equal(matchesPreFilter('GDS Cyber-Frontier SOC Manager', kws), 'soc');
    assert.equal(matchesPreFilter('AI Productivity & Adoption Lead (M365 Copilot)', kws), 'm365 copilot');
    assert.equal(matchesPreFilter('SAP Agentic AI Engineer', kws), 'sap');
    assert.equal(matchesPreFilter('Senior ABAP Developer', kws), 'abap');
    assert.equal(matchesPreFilter('Lead FICO Consultant', kws), 'fico');
    assert.equal(matchesPreFilter('Salesforce Technical Architect', kws), 'salesforce');
    assert.equal(matchesPreFilter('Workday Integration Lead', kws), 'workday');
    assert.equal(matchesPreFilter('Senior Accountant', kws), 'accountant');
    assert.equal(matchesPreFilter('Finance Manager - India', kws), 'finance manager');
  });

  it('does NOT false-positive on substrings like "social" or "associate" or "safety"', () => {
    const kws = parsePreFilterKeywords('soc, sales, intern, junior');
    assert.equal(matchesPreFilter('Associate Embedded AI Architect', kws), null);
    assert.equal(matchesPreFilter('Social Media Manager', kws), null);
    assert.equal(matchesPreFilter('Functional Safety ADAS Architect', kws), null);
    assert.equal(matchesPreFilter('Principal Edge AI Inference Architect', kws), null);
  });

  it('returns null when keyword list is empty', () => {
    assert.equal(matchesPreFilter('Cybersecurity Architect', []), null);
  });
});

describe('formatBatchStatusMessage (Post-Batch Banner Contract)', () => {
  it('never falsely reports "0 job listings extracted" after a completed batch', () => {
    const msg = formatBatchStatusMessage({
      pendingCount: 0,
      scannedEmailsCount: 2,
      lastBatchSummary: { evaluated: 8, skippedFiltered: 3, skippedEvaluated: 1 },
    });
    assert.ok(!msg.includes('0 job listings extracted'));
    assert.ok(msg.includes('8'));
    assert.ok(msg.includes('3'));
  });

  it('shows 0 extracted only when scan truly extracted nothing and no batch ran', () => {
    const msg = formatBatchStatusMessage({
      pendingCount: 0,
      scannedEmailsCount: 2,
      lastBatchSummary: null,
    });
    assert.ok(msg.includes('0 job listings extracted'));
  });
});
