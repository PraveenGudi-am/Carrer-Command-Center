import type { BaseResume, FitEvaluation, JobRecord, ResumeVariant } from '../types.ts';
import { ATS_COVERAGE_METHOD, SCORING_METHOD, computeJdContentHash, evaluationJdHash, evaluationResumeText, normalizeForQuoteMatch, containsWholePhrase } from './deterministicScoring.ts';

/** Saved scores are only actionable for the same rubric version, JD and active resume. */
export function currentEvaluation(job: JobRecord, resumes: BaseResume[], evaluation?: FitEvaluation): FitEvaluation | undefined {
  const resume = resumes.find((item) => item.region === job.activeRegion);
  if (!evaluation || !resume || !resume.markdownContent.trim() ||
      evaluation.jobId !== job.id || evaluation.regionUsed !== job.activeRegion ||
      evaluation.scoringMethod !== SCORING_METHOD ||
      evaluation.atsCoverage?.method !== ATS_COVERAGE_METHOD ||
      evaluation.atsCoverage.jdHash !== evaluationJdHash(job.rawJd) ||
      evaluation.atsCoverage.resumeHash !== computeJdContentHash(evaluationResumeText(resume))) {
    return undefined;
  }
  return evaluation;
}

/** Never combine the job's denormalized historical fit with a different evaluation. */
export function displayJobScore(job: JobRecord, evaluation?: FitEvaluation): JobRecord {
  return { ...job, fitScore: evaluation?.overallScore ?? -1, verdict: evaluation?.verdict ?? 'Pending' };
}

/** Same denominator as the base evaluation, restricted to the generated resume highlights.
 * Exclude the cover letter, target-job metadata, and lines marked as needing input.
 */
export function draftWordingCoverage(evaluation: FitEvaluation, resume: BaseResume, draft: ResumeVariant): { matchedCount: number; totalCount: number; percentage: number } | null {
  const coverage = evaluation.atsCoverage;
  if (!coverage?.totalCount || coverage.method !== ATS_COVERAGE_METHOD ||
      draft.jobId !== evaluation.jobId || draft.regionUsed !== evaluation.regionUsed) return null;
  const terms = [...new Set([...coverage.matchedKeywords, ...coverage.missingKeywords])];
  if (terms.length !== coverage.totalCount) return null;
  const text = [
    resume.headerLine,
    draft.tailoredSummary,
    ...draft.prioritizedSkills,
    ...draft.rewrittenBullets.map((bullet) => bullet.tailored_bullet),
  ].join('\n').split('\n').filter((line) => !/\[NEED INPUT\b/i.test(line)).join('\n');
  const normalized = normalizeForQuoteMatch(text);
  const matchedCount = terms.filter((term) => containsWholePhrase(normalized, normalizeForQuoteMatch(term))).length;
  return { matchedCount, totalCount: terms.length, percentage: Math.round(matchedCount / terms.length * 100) };
}
