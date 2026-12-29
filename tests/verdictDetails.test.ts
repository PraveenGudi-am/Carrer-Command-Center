import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildVerdictDetails,
  deriveApplicationDecision,
  getDecisionTooltip,
} from '../src/lib/verdictDetails.ts';
import type { EvidenceMatrixItem } from '../src/types.ts';

describe('deriveApplicationDecision', () => {
  it('returns null for unevaluated jobs', () => {
    assert.equal(deriveApplicationDecision({ score: -1, verdict: 'Pending' }), null);
  });

  it('returns Apply for Strong Fit with score >= 7.5', () => {
    assert.equal(deriveApplicationDecision({ score: 8.8, verdict: 'Strong Fit' }), 'Apply');
    assert.equal(deriveApplicationDecision({ score: 7.5, verdict: 'Strong Fit' }), 'Apply');
  });

  it('returns Consider for Stretch roles', () => {
    assert.equal(deriveApplicationDecision({ score: 6.8, verdict: 'Stretch' }), 'Consider');
    assert.equal(deriveApplicationDecision({ score: 5.5, verdict: 'Stretch' }), 'Consider');
  });

  it('NEVER returns Apply for Pivot Required or Skip even if raw score is 10.0', () => {
    assert.notEqual(deriveApplicationDecision({ score: 10.0, verdict: 'Pivot Required' }), 'Apply');
    assert.equal(deriveApplicationDecision({ score: 10.0, verdict: 'Skip' }), 'Skip');
  });

  it('returns Consider for Pivot Required >= 5.0 only with >= 50% Strong/Partial foundation', () => {
    const solidMatrix: EvidenceMatrixItem[] = [
      { requirement: 'C++', status: 'Strong Match', resume_evidence: 'C++20', notes: '' },
      { requirement: 'ROS 2', status: 'Partial', resume_evidence: 'Middleware', notes: '' },
      { requirement: 'CUDA', status: 'Gap', resume_evidence: '', notes: '' },
    ];
    assert.equal(
      deriveApplicationDecision({ score: 5.5, verdict: 'Pivot Required', evidenceMatrix: solidMatrix }),
      'Consider'
    );

    const weakMatrix: EvidenceMatrixItem[] = [
      { requirement: 'SAP', status: 'Gap', resume_evidence: '', notes: '' },
      { requirement: 'ABAP', status: 'Gap', resume_evidence: '', notes: '' },
      { requirement: 'FICO', status: 'Partial', resume_evidence: '', notes: '' },
    ];
    assert.equal(
      deriveApplicationDecision({ score: 5.2, verdict: 'Pivot Required', evidenceMatrix: weakMatrix }),
      'Skip'
    );
  });

  it('returns Skip for low scores and Skip verdict', () => {
    assert.equal(deriveApplicationDecision({ score: 3.0, verdict: 'Skip' }), 'Skip');
    assert.equal(deriveApplicationDecision({ score: 4.5, verdict: 'Pivot Required' }), 'Skip');
  });
});

describe('getDecisionTooltip', () => {
  it('provides concise English guidance for each decision label', () => {
    assert.ok(getDecisionTooltip('Apply').toLowerCase().includes('apply'));
    assert.ok(getDecisionTooltip('Consider').toLowerCase().includes('tailor'));
    assert.ok(getDecisionTooltip('Skip').toLowerCase().includes('not'));
  });
});

describe('buildVerdictDetails', () => {
  it('builds structured strengths, gaps, quickImprovement, and worthIt from full evaluation', () => {
    const details = buildVerdictDetails({
      score: 6.8,
      verdict: 'Stretch',
      oneLineSummary: 'Strong embedded C++ background with minor cloud gap.',
      strengths: ['11+ years C++20', 'Automotive Linux delivery', 'Munich local', 'Extra fourth item'],
      weaknessesAndRisks: ['No AWS production metrics', 'German B1 vs B2+'],
      evidenceMatrix: [
        { requirement: 'AWS Lambda', status: 'Gap', resume_evidence: '', notes: '' },
        { requirement: 'German B2+', status: 'Partial', resume_evidence: 'B1', notes: '' },
      ],
    });
    assert.equal(details.decision, 'Consider');
    assert.equal(details.strengths.length, 3);
    assert.equal(details.gaps.length, 2);
    assert.ok(details.quickImprovement.includes('AWS'));
    assert.ok(details.worthIt.toLowerCase().includes('yes') || details.worthIt.toLowerCase().includes('conditionally'));
  });

  it('falls back to evidenceMatrix when strengths and weaknessesAndRisks are empty', () => {
    const details = buildVerdictDetails({
      score: 8.4,
      verdict: 'Strong Fit',
      oneLineSummary: 'Strong overall alignment.',
      evidenceMatrix: [
        { requirement: 'Embedded Linux', status: 'Strong Match', resume_evidence: '8 yrs', notes: '' },
        { requirement: 'QNX Safety', status: 'Strong Match', resume_evidence: 'QNX', notes: '' },
        { requirement: 'Docker CI', status: 'Partial', resume_evidence: 'CI', notes: '' },
      ],
    });
    assert.equal(details.decision, 'Apply');
    assert.deepEqual(details.strengths, ['Embedded Linux', 'QNX Safety']);
    assert.deepEqual(details.gaps, ['Docker CI']);
    assert.ok(details.worthIt.toLowerCase().includes('high-priority'));
  });

  it('gives honest Skip guidance without encouraging heavy rewrites', () => {
    const details = buildVerdictDetails({
      score: 2.5,
      verdict: 'Skip',
      oneLineSummary: 'Enterprise SAP role outside embedded domain.',
      strengths: [],
      weaknessesAndRisks: ['No SAP ABAP', 'No FICO'],
    });
    assert.equal(details.decision, 'Skip');
    assert.ok(details.worthIt.toLowerCase().includes('no'));
    assert.ok(details.quickImprovement.toLowerCase().includes('save your effort') || details.quickImprovement.toLowerCase().includes('skip'));
  });
});
