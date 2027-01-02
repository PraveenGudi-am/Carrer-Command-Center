import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SCORING_METHOD, computeAtsCoverage, computeDeterministicEvaluation,
  evaluationResumeText, hasCompleteClassification, isQuoteRelevantToRequirement,
  type ClassifiedRequirementInput,
} from '../src/lib/deterministicScoring.ts';
import { currentEvaluation, displayJobScore, draftWordingCoverage } from '../src/lib/evaluationPresentation.ts';
import { buildVerdictDetails } from '../src/lib/verdictDetails.ts';
import type { BaseResume, FitEvaluation, JobRecord, ResumeVariant } from '../src/types.ts';

const JD = `Staff AI Architect
Responsibilities:
Design reliable customer-facing services and develop scalable inference architectures,
including production observability, architecture reviews, security controls, and collaboration
with stakeholders on deployment, testing, experimentation, reliability, and research.
Requirements:
10+ years of engineering experience with hands-on expertise in Amazon Web Services,
Kubernetes, machine learning and large language models. Deliver measurable outcomes
and mentor colleagues implementing robust distributed workloads.
Preferred qualifications:
Experience with PostgreSQL, Rust, Terraform, and nonprofit research partnerships.
Our benefits include annual vacation, wellness programs, community volunteering,
parental leave, insurance, flexible schedules, compensation, and commuter allowances.
Successful candidates communicate clearly, manage complex tradeoffs, document decisions,
prioritize privacy, and demonstrate results in fast-moving environments.`;
const RESUME = '12 years engineering. Deployed AWS workloads on K8s. Built ML and LLM systems. Implemented Postgres.';
const requirements: ClassifiedRequirementInput[] = [
  { requirement: 'Amazon Web Services', matchTerms: ['Amazon Web Services', 'AWS'], priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Deployed AWS workloads on K8s', notes: '' },
  { requirement: 'Kubernetes', matchTerms: ['Kubernetes', 'K8s'], priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Deployed AWS workloads on K8s', notes: '' },
  { requirement: 'machine learning', matchTerms: ['machine learning', 'ML'], priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Built ML and LLM systems', notes: '' },
  { requirement: 'large language models', matchTerms: ['large language models', 'LLM'], priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Built ML and LLM systems', notes: '' },
  { requirement: 'PostgreSQL', matchTerms: ['PostgreSQL', 'Postgres'], priority: 'nice', category: 'skills', status: 'Strong Match', resume_quote: 'Implemented Postgres', notes: '' },
  ...['Rust', 'Terraform', 'nonprofit research partnerships'].map((term): ClassifiedRequirementInput => ({
    requirement: term, matchTerms: [term], priority: 'nice', category: 'skills', status: 'Gap', resume_quote: '', notes: '',
  })),
];
const evalResult = (resume: string, rubric = requirements, jd = JD) =>
  computeDeterministicEvaluation({ rawJd: jd, fullResumeText: resume, classifiedItems: rubric });

describe('Applicant-side scoring consistency', () => {
  it('strong evidence fit despite absent exact wording; distinguish truthful rephrasing from real gaps', () => {
    const result = evalResult(RESUME);
    assert.equal(result.score, 8.3);
    assert.equal(result.verdict, 'Strong Fit');
    assert.equal(result.atsCoverage.percentage, 0);
    assert.equal(result.atsCoverage.totalCount, 8);
    assert.equal(result.atsCoverage.supportedMissingKeywords?.length, 5);
    assert.ok(!result.atsCoverage.supportedMissingKeywords?.includes('rust'));
    const guidance = buildVerdictDetails({ score: result.score, verdict: result.verdict, evidenceMatrix: result.evidenceMatrix, atsCoverage: result.atsCoverage });
    assert.equal(guidance.decision, 'Apply');
    assert.match(guidance.quickImprovement, /Tailor before applying/);
    const reworded = evalResult(RESUME + ' Amazon Web Services (AWS), Kubernetes (K8s), machine learning (ML), large language models (LLM), PostgreSQL (Postgres).');
    assert.equal(reworded.score, result.score);
    assert.equal(reworded.atsCoverage.percentage, 63);
  });
  it('high keyword coverage cannot override missing experience or mandatory gaps', () => {
    const stuffed = evalResult(RESUME + ' ' + JD, requirements.map((r) => ({ ...r, status: 'Gap', resume_quote: '' })));
    assert.equal(stuffed.atsCoverage.percentage, 100);
    assert.equal(stuffed.score, 1);
    assert.equal(stuffed.verdict, 'Skip');
    assert.equal(buildVerdictDetails({ score: stuffed.score, verdict: stuffed.verdict, atsCoverage: stuffed.atsCoverage }).decision, 'Skip');
  });
  it('rejects generic shared words as evidence for a specific technical requirement', () => {
    assert.equal(isQuoteRelevantToRequirement({ requirement: 'Rust production systems', quote: 'Built production systems', category: 'skills', matchTerms: ['Rust'] }), false);
  });
  it('ignores marketing, absent aliases, and repeated rubric terms; respects phrase boundaries', () => {
    const coverage = computeAtsCoverage(JD + ' PostgreSQL Java JavaScript Python.', 'JavaScript PostgreSQL', [
      { requirement: 'Java', matchTerms: ['Java'], category: 'skills', priority: 'must' },
      { requirement: 'PostgreSQL', matchTerms: ['PostgreSQL', 'Postgres'], category: 'skills', priority: 'must' },
      { requirement: 'PostgreSQL', matchTerms: ['PostgreSQL'], category: 'skills', priority: 'nice' },
    ]);
    assert.equal(coverage.totalCount, 2);
    assert.equal(coverage.percentage, 50);
    assert.deepEqual(coverage.missingKeywords, ['java']);
    assert.deepEqual(coverage.matchedKeywords, ['postgresql']);
  });
  it('insufficient JD has no numeric wording denominator', () => {
    const result = evalResult(RESUME, requirements, 'AI architect wanted.');
    assert.equal(result.score, -1);
    assert.equal(result.atsCoverage.totalCount, 0);
    assert.deepEqual(result.atsCoverage.matchedKeywords, []);
  });
  it('rejects incomplete or duplicate provider output rather than scoring it as candidate gaps', () => {
    const item = (id: number) => ({ id, status: 'Gap', resume_quote: '', notes: '' });
    assert.equal(hasCompleteClassification([item(1), item(2)], 2), true);
    assert.equal(hasCompleteClassification([item(1), item(1)], 2), false);
    assert.equal(hasCompleteClassification([item(1)], 2), false);
  });
  it('checks draft wording against the same denominator without cover-letter or unresolved input terms', () => {
    const resume = { region: 'IND', headerLine: '', markdownContent: RESUME } as BaseResume;
    const det = evalResult(evaluationResumeText(resume));
    const ev = { jobId: 'job1', regionUsed: resume.region, atsCoverage: det.atsCoverage } as FitEvaluation;
    const draft = { jobId: 'job1', regionUsed: resume.region, tailoredSummary: 'Amazon Web Services and Kubernetes',
      prioritizedSkills: ['machine learning', 'Rust [NEED INPUT]'], rewrittenBullets: [],
      coverLetter: 'Terraform, PostgreSQL and nonprofit research partnerships' } as unknown as ResumeVariant;
    assert.deepEqual(draftWordingCoverage(ev, resume, draft), { matchedCount: 3, totalCount: 8, percentage: 38 });
    assert.equal(draftWordingCoverage(ev, resume, { ...draft, regionUsed: 'DE' }), null);
  });
  it('only presents fit and wording for the actual current resume and JD and hides legacy results', () => {
    const resume = { region: 'IND', headerLine: '', markdownContent: RESUME } as BaseResume;
    const job = { id: 'job1', activeRegion: 'IND', rawJd: JD, fitScore: 10, verdict: 'Strong Fit' } as JobRecord;
    const det = evalResult(evaluationResumeText(resume));
    const ev = { jobId: job.id, regionUsed: resume.region, overallScore: det.score, verdict: det.verdict, scoringMethod: SCORING_METHOD, atsCoverage: det.atsCoverage } as FitEvaluation;
    assert.equal(displayJobScore(job, currentEvaluation(job, [resume], ev)).fitScore, 8.3);
    assert.equal(currentEvaluation({ ...job, rawJd: JD + ' Mandatory Rust.' }, [resume], ev), undefined);
    assert.equal(currentEvaluation(job, [{ ...resume, markdownContent: RESUME + ' Terraform' }], ev), undefined);
    assert.equal(currentEvaluation({ ...job, activeRegion: 'DE' } as JobRecord, [resume], ev), undefined);
    assert.equal(currentEvaluation(job, [resume], { ...ev, scoringMethod: 'deterministic_v2' }), undefined);
    assert.equal(displayJobScore(job, undefined).fitScore, -1);
  });
});
