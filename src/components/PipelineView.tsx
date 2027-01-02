import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck2,
  Loader2,
  Printer,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  buildTailoredMarkdown,
  downloadMarkdownFile,
  openPrintReadyHtmlDocument,
} from '../lib/exportUtils.ts';
import { countNeedInputTags, sanitizeExternalUrl } from '../lib/regionAndDedup.ts';
import {
  getProfileDisplayLabel,
  getResumeRegionGroup,
  getResumeRoleTrack,
} from '../lib/resumeGuards.ts';
import { currentEvaluation, draftWordingCoverage } from '../lib/evaluationPresentation.ts';
import { buildVerdictDetails, deriveApplicationDecision } from '../lib/verdictDetails.ts';
import type {
  BaseResume,
  FitEvaluation,
  JobPortal,
  JobRecord,
  JobStatus,
  PrepKit,
  RegionCode,
  ResumeVariant,
} from '../types.ts';
import { NeedInputText } from './NeedInputText.tsx';
import { DecisionTag, RegionTag, ScoreTag, StatusTag } from './StatusVisuals.tsx';

const ALL_STATUSES: JobStatus[] = [
  'New',
  'Shortlisted',
  'Applied',
  'Interviewing',
  'Rejected',
  'Skipped',
];

const ALL_PORTALS: JobPortal[] = [
  'LinkedIn',
  'Indeed',
  'Naukri',
  'Foundit',
  'StepStone',
  'XING',
  'Glassdoor',
  'Instahyre',
  'Company Portal',
  'Other',
];

interface PipelineViewProps {
  jobs: JobRecord[];
  resumes: BaseResume[];
  evaluations: Record<string, FitEvaluation>;
  variants: Record<string, ResumeVariant>;
  prepKits: Record<string, PrepKit>;
  selectedJobId: string | null;
  onSelectJob: (jobId: string | null) => void;
  onUpdateStatus: (jobId: string, status: JobStatus) => Promise<void>;
  onOverrideRegion: (jobId: string, region: RegionCode) => Promise<void>;
  onDeleteJob: (jobId: string) => Promise<void>;
  onEvaluateJob: (jobId: string) => Promise<void>;
  onGenerateTailor: (jobId: string) => Promise<void>;
  onSaveVariant: (variant: ResumeVariant) => Promise<void>;
  onGeneratePrep: (jobId: string) => Promise<void>;
  onEnrichJobJd: (jobId: string) => Promise<{ enriched: boolean; note?: string }>;
  enrichingJobId?: string | null;
  busyAction: { jobId: string; type: 'eval' | 'tailor' | 'prep' } | null;
  actionError: string | null;
}

export function PipelineView({
  jobs,
  resumes,
  evaluations,
  variants,
  prepKits,
  selectedJobId,
  onSelectJob,
  onUpdateStatus,
  onOverrideRegion,
  onDeleteJob,
  onEvaluateJob,
  onGenerateTailor,
  onSaveVariant,
  onGeneratePrep,
  onEnrichJobJd,
  enrichingJobId,
  busyAction,
  actionError,
}: PipelineViewProps) {
  const [regionFilter, setRegionFilter] = useState<'ALL' | RegionCode>('ALL');
  const [portalFilter, setPortalFilter] = useState<'ALL' | JobPortal>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | JobStatus>('ALL');
  const [minScoreFilter, setMinScoreFilter] = useState<number>(0);
  const [searchQuery, setSearchQuery] = useState('');

  const [activeTab, setActiveTab] = useState<'eval' | 'tailor' | 'prep' | 'jd'>('eval');
  const [variantDraft, setVariantDraft] = useState<ResumeVariant | null>(null);
  const [savingVariant, setSavingVariant] = useState(false);
  const [variantSavedMsg, setVariantSavedMsg] = useState<string | null>(null);
  const [jdFeedback, setJdFeedback] = useState<{
    jobId: string;
    enriched: boolean;
    note: string;
  } | null>(null);

  const selectedJob = jobs.find((j) => j.id === selectedJobId) || null;
  const selectedEval = selectedJob ? currentEvaluation(selectedJob, resumes, evaluations[selectedJob.id]) || null : null;
  const selectedVariant = selectedJob ? variants[selectedJob.id] || null : null;
  const selectedPrep = selectedJob ? prepKits[selectedJob.id] || null : null;
  const activeBaseResume = selectedJob
    ? resumes.find((r) => r.region === selectedJob.activeRegion) || null
    : null;

  useEffect(() => {
    setVariantDraft(selectedVariant ? { ...selectedVariant } : null);
    setVariantSavedMsg(null);
  }, [selectedJobId, selectedVariant]);

  const filteredJobs = jobs.filter((job) => {
    if (regionFilter !== 'ALL' && job.activeRegion !== regionFilter) return false;
    if (portalFilter !== 'ALL' && job.portal !== portalFilter) return false;
    if (statusFilter !== 'ALL' && job.status !== statusFilter) return false;
    if (minScoreFilter > 0 && job.fitScore < minScoreFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const hay = `${job.title} ${job.company} ${job.location} ${job.portal}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const handleSaveVariantDraft = async () => {
    if (!variantDraft) return;
    setSavingVariant(true);
    setVariantSavedMsg(null);
    try {
      const combined = [
        variantDraft.tailoredSummary,
        ...variantDraft.prioritizedSkills,
        ...variantDraft.rewrittenBullets.map((b) => b.tailored_bullet),
        variantDraft.coverLetter,
      ].join('\n');
      await onSaveVariant({
        ...variantDraft,
        needInputCount: countNeedInputTags(combined),
      });
      setVariantSavedMsg('Tailored documents saved.');
    } finally {
      setSavingVariant(false);
    }
  };

  if (selectedJob && activeBaseResume) {
    const draftCoverage = selectedEval && variantDraft
      ? draftWordingCoverage(selectedEval, activeBaseResume, variantDraft)
      : null;
    const safeUrl = sanitizeExternalUrl(selectedJob.url);
    const isEvalBusy =
      busyAction?.jobId === selectedJob.id && busyAction.type === 'eval';
    const isTailorBusy =
      busyAction?.jobId === selectedJob.id && busyAction.type === 'tailor';
    const isPrepBusy =
      busyAction?.jobId === selectedJob.id && busyAction.type === 'prep';

    const prepEligible =
      selectedJob.status === 'Shortlisted' || selectedJob.status === 'Interviewing';

    return (
      <div className="space-y-6">
        {/* Back & Header */}
        <div className="no-print flex flex-col gap-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => onSelectJob(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Job Pipeline
            </button>

            <div className="flex flex-wrap items-center gap-2">
              {safeUrl && (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  Open Original Job Link
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}

              {selectedJob.status !== 'Applied' && (
                <button
                  type="button"
                  onClick={() => onUpdateStatus(selectedJob.id, 'Applied')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Mark as Applied
                </button>
              )}

              <button
                type="button"
                onClick={() => onDeleteJob(selectedJob.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/25 hover:bg-rose-500/10 text-rose-600 dark:text-rose-400 text-xs font-medium transition-colors"
                title="Remove job from pipeline"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className="text-xl sm:text-2xl font-semibold text-slate-900 dark:text-slate-100">
                {selectedJob.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {selectedJob.company}
                </span>
                <span aria-hidden="true">·</span>
                <span>{selectedJob.location}</span>
                <span aria-hidden="true">·</span>
                <span>{selectedJob.portal}</span>
                {selectedJob.appliedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                      Applied {selectedJob.appliedAt.slice(0, 10)}
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* Region Routing Override + Pipeline Status */}
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  Resume Route:
                </span>
                <div className="inline-flex flex-wrap items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  {resumes.map((r) => (
                    <button
                      key={r.region}
                      type="button"
                      onClick={() => onOverrideRegion(selectedJob.id, r.region)}
                      title={getProfileDisplayLabel(r)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                        selectedJob.activeRegion === r.region
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {getProfileDisplayLabel(r)}
                    </button>
                  ))}
                </div>
              </div>

              <select
                value={selectedJob.status}
                onChange={(e) =>
                  onUpdateStatus(selectedJob.id, e.target.value as JobStatus)
                }
                aria-label="Pipeline status"
                className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <ScoreTag score={selectedJob.fitScore} verdict={selectedJob.verdict} />
              {selectedJob.fitScore >= 0 && (
                <DecisionTag
                  decision={deriveApplicationDecision({
                    score: selectedJob.fitScore,
                    verdict: selectedJob.verdict,
                    evidenceMatrix: selectedEval?.evidenceMatrix,
                    confidenceLevel: selectedEval?.confidenceLevel,
                  })}
                  href={sanitizeExternalUrl(selectedJob.url)}
                />
              )}
            </div>
          </div>

          {actionError && (
            <div className="px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300">
              {actionError}
            </div>
          )}

          {/* Workspace Tabs */}
          <div className="flex flex-wrap items-center gap-1 pt-2 border-t border-slate-200 dark:border-slate-800">
            {[
              { id: 'eval' as const, label: 'Fit Evaluation' },
              { id: 'tailor' as const, label: 'Tailor Documents' },
              { id: 'prep' as const, label: 'Prep Pack' },
              { id: 'jd' as const, label: 'Original JD' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* TAB 1: Fit Evaluation */}
        {activeTab === 'eval' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Fit Assessment — {getResumeRegionGroup(activeBaseResume)} · {getResumeRoleTrack(activeBaseResume)}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {selectedEval ? 'Evaluated against' : 'Evaluation will use'} {activeBaseResume.fileName} ({activeBaseResume.headerLine || 'header not set'}).
                </p>
              </div>
              <button
                type="button"
                disabled={isEvalBusy}
                onClick={() => onEvaluateJob(selectedJob.id)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
              >
                {isEvalBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {isEvalBusy
                  ? 'Running Evaluation...'
                  : selectedEval
                    ? 'Re-evaluate Fit'
                    : 'Evaluate Fit'}
              </button>
            </div>

            {!selectedEval ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  {evaluations[selectedJob.id] ? 'Saved evaluation is outdated (scoring method, JD or active resume changed). Re-evaluate to see current fit and terminology coverage.' : `This role has not been evaluated against your ${selectedJob.activeRegion} base resume yet.`}
                </p>
                <button
                  type="button"
                  disabled={isEvalBusy}
                  onClick={() => onEvaluateJob(selectedJob.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Run Fit Evaluation
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {selectedEval.regionUsed !== selectedJob.activeRegion && (
                  <div className="px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300">
                    Active route changed to {getProfileDisplayLabel(resumes.find((r) => r.region === selectedJob.activeRegion), selectedJob.activeRegion)}, while this evaluation ran against {getProfileDisplayLabel(resumes.find((r) => r.region === selectedEval.regionUsed), selectedEval.regionUsed)}. Click Re-evaluate Fit to align.
                  </div>
                )}

                {selectedEval.verdict === 'Not eligible' && (
                  <div className="px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                    <span className="font-semibold">Not eligible:</span>{' '}
                    One or more hard eligibility requirements (work permit, location, or language) failed based on your full resume. The numeric score reflects skill alignment capped at 5.9, not application viability.
                  </div>
                )}

                {selectedEval.failedCandidates && selectedEval.failedCandidates.length > 0 && (
                  <div className="px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                    <span className="font-semibold">
                      {selectedEval.failedCandidates.length} resume(s) excluded from ranking due to evaluation error:
                    </span>{' '}
                    {selectedEval.failedCandidates
                      .map((fc) => `${fc.label} (${fc.error})`)
                      .join(' · ')}
                  </div>
                )}

                {selectedEval.confidenceLevel === 'snippet_only' ||
                selectedEval.verdict === 'Insufficient Evidence' ? (
                  <div className="px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200 leading-relaxed">
                    <span className="font-semibold">Not enough information to score reliably.</span>{' '}
                    This posting only has a short alert snippet or fewer than 3 verifiable requirements. Open the job link, copy the full job description, update the role, and re-run evaluation.
                  </div>
                ) : selectedEval.confidenceLevel === 'partial_jd' ? (
                  <div className="px-4 py-2.5 rounded-lg bg-amber-500/5 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-200">
                    <span className="font-semibold">Partial JD confidence:</span> Some job details may be missing. Paste the complete description for maximum accuracy.
                  </div>
                ) : null}

                {selectedEval.recommendedCandidates &&
                  selectedEval.recommendedCandidates.length >= 2 && (
                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                      <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                            Best-Fit Role Match ({getResumeRegionGroup(activeBaseResume)})
                          </h3>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            Compared {selectedEval.recommendedCandidates.length} resumes in this region to recommend your strongest role track.
                          </p>
                        </div>
                      </div>
                      <div className="divide-y divide-slate-200 dark:divide-slate-800">
                        {selectedEval.recommendedCandidates.map((cand, idx) => {
                          const isTop = idx === 0;
                          const isActive = selectedJob.activeRegion === cand.region;
                          return (
                            <div
                              key={cand.region}
                              className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs bg-white dark:bg-slate-900"
                            >
                              <div className="min-w-0 space-y-0.5">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {cand.label}
                                  </span>
                                  {isTop && (
                                    <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                      Recommended
                                    </span>
                                  )}
                                  {isActive && (
                                    <span className="text-[11px] font-medium text-sky-700 dark:text-sky-400">
                                      Active
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                                  {cand.oneLineReason}
                                </p>
                              </div>
                              <div className="flex items-center gap-3 shrink-0">
                                <div className="text-right">
                                  <div className="font-mono font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                                    {cand.score >= 0 ? `${cand.score.toFixed(1)}/10` : '—'}
                                  </div>
                                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                                    {cand.verdict}
                                  </div>
                                </div>
                                {!isActive && (
                                  <button
                                    type="button"
                                    onClick={() => onOverrideRegion(selectedJob.id, cand.region)}
                                    className="px-2.5 py-1.5 rounded-md border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
                                  >
                                    Use This Resume
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
                  <div className="lg:col-span-2 space-y-3">
                    {(() => {
                      const details = buildVerdictDetails({
                        score: selectedEval.overallScore,
                        verdict: selectedEval.verdict,
                        oneLineSummary: selectedEval.oneLineSummary,
                        strengths: selectedEval.strengths,
                        weaknessesAndRisks: selectedEval.weaknessesAndRisks,
                        evidenceMatrix: selectedEval.evidenceMatrix,
                        atsCoverage: selectedEval.atsCoverage,
                        confidenceLevel: selectedEval.confidenceLevel,
                      });
                      return (
                        <>
                          <div className="flex flex-wrap items-center gap-2.5">
                            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                              Application guidance
                            </span>
                            <DecisionTag
                              decision={details.decision}
                              href={sanitizeExternalUrl(selectedJob.url)}
                            />
                            {selectedEval.confidenceLevel && (
                              <span
                                className={`text-[11px] font-medium px-2 py-0.5 rounded border ${
                                  selectedEval.confidenceLevel === 'full_jd'
                                    ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : 'border-amber-500/25 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                                }`}
                              >
                                {selectedEval.confidenceLevel === 'full_jd'
                                  ? 'Full JD'
                                  : selectedEval.confidenceLevel === 'partial_jd'
                                    ? 'Partial JD'
                                    : 'Snippet Only'}
                              </span>
                            )}
                            {selectedEval.scoringMethod === 'deterministic_v3' && (
                              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                                Deterministic weighted score
                              </span>
                            )}
                          </div>
                          <p className="text-base font-medium text-slate-900 dark:text-slate-100 leading-relaxed">
                            <NeedInputText text={selectedEval.oneLineSummary} />
                          </p>
                          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                            <NeedInputText text={selectedEval.seniorityAlignment} />
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Quick Win to Improve
                              </div>
                              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                {details.quickImprovement}
                              </p>
                            </div>
                            <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                                Worth It for Your Profile?
                              </div>
                              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                                {details.worthIt}
                              </p>
                            </div>
                          </div>
                        </>
                      );
                    })()}
                  </div>

                  <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2">
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      Location & Visa Check ({selectedEval.regionUsed})
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                      {selectedEval.locationAndVisaCheck}
                    </p>
                    {(selectedEval.modelUsed || selectedEval.judgeNote) && (
                      <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1">
                        {selectedEval.modelUsed && (
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            Model: {selectedEval.modelUsed}
                          </div>
                        )}
                        {selectedEval.judgeNote && (
                          <div className="text-[11px] text-sky-600 dark:text-sky-400 leading-relaxed">
                            {selectedEval.judgeNote}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Eligibility Gates, Category Breakdown & ATS Coverage */}
                {(selectedEval.eligibilityGates ||
                  selectedEval.scoreBreakdown ||
                  selectedEval.atsCoverage) && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {selectedEval.eligibilityGates && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Eligibility Gates
                        </div>
                        <div className="space-y-2 text-xs">
                          {(
                            [
                              ['Work Permit', selectedEval.eligibilityGates.workPermit],
                              ['Location', selectedEval.eligibilityGates.location],
                              ['Language', selectedEval.eligibilityGates.language],
                            ] as const
                          ).map(([label, gate]) => (
                            <div key={label} className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-slate-800 dark:text-slate-200">
                                  {label}
                                </span>
                                <span
                                  className={`text-[11px] font-semibold uppercase tracking-wide ${
                                    gate.status === 'pass'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : gate.status === 'fail'
                                        ? 'text-rose-700 dark:text-rose-400'
                                        : 'text-slate-500 dark:text-slate-400'
                                  }`}
                                >
                                  {gate.status}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-snug">
                                {gate.reason}
                              </p>
                              {gate.quote && (
                                <p className="text-[10px] font-mono text-slate-600 dark:text-slate-400 leading-snug">
                                  &ldquo;{gate.quote}&rdquo;{' '}
                                  <span
                                    className={
                                      gate.quoteVerified === false
                                        ? 'text-rose-600 dark:text-rose-400 font-sans font-medium'
                                        : 'text-emerald-600 dark:text-emerald-400 font-sans font-medium'
                                    }
                                  >
                                    {gate.quoteVerified === false ? '(unverified)' : '(verified)'}
                                  </span>
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedEval.scoreBreakdown && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          Score Breakdown
                        </div>
                        <div className="divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
                          {(
                            [
                              ['Skills', selectedEval.scoreBreakdown.skills],
                              ['Domain', selectedEval.scoreBreakdown.domain],
                              ['Seniority', selectedEval.scoreBreakdown.seniority],
                              ['Recency', selectedEval.scoreBreakdown.recency],
                              ['Impact', selectedEval.scoreBreakdown.impact],
                            ] as const
                          ).map(([label, val]) => (
                            <div
                              key={label}
                              className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                            >
                              <span className="text-slate-700 dark:text-slate-300">{label}</span>
                              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                                {typeof val === 'number' ? `${val.toFixed(1)}/10` : '—'}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {selectedEval.atsCoverage && (
                      <div className="rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                            Base résumé · JD wording (ATS proxy)
                          </span>
                          <span className="font-mono tabular-nums text-xs font-semibold text-slate-900 dark:text-slate-100">
                            {selectedEval.atsCoverage.totalCount > 0
                              ? `${selectedEval.atsCoverage.percentage}% (${selectedEval.atsCoverage.matchedCount}/${selectedEval.atsCoverage.totalCount})`
                              : 'N/A'}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          Exact wording of JD requirement terms in the evaluated base résumé. This is an ATS proxy, not a screening probability. Fit measures weighted evidence; a high fit can still need wording changes.
                        </p>
                        {!!selectedEval.atsCoverage.supportedMissingKeywords?.length && (
                          <div className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed">
                            <strong>Potential truthful rewording:</strong>{' '}
                            {selectedEval.atsCoverage.supportedMissingKeywords.join(', ')}.
                            Verify the equivalence before adding these terms. Missing experience is not fixed by rewording.
                          </div>
                        )}
                        {selectedEval.atsCoverage.matchedKeywords.length > 0 && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                              Matched:{' '}
                            </span>
                            {selectedEval.atsCoverage.matchedKeywords.join(', ')}
                          </div>
                        )}
                        {selectedEval.atsCoverage.missingKeywords.length > 0 && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                            <span className="font-semibold text-amber-700 dark:text-amber-400">
                              Missing wording (review evidence):{' '}
                            </span>
                            {selectedEval.atsCoverage.missingKeywords.join(', ')}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Evidence Matrix Table */}
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Requirement Evidence Matrix
                  </h3>
                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-3 font-medium">JD Requirement</th>
                          <th className="py-2.5 px-3 font-medium w-28">Weight</th>
                          <th className="py-2.5 px-3 font-medium w-28">Status</th>
                          <th className="py-2.5 px-3 font-medium">Verified Resume Evidence</th>
                          <th className="py-2.5 px-3 font-medium">Notes</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {selectedEval.evidenceMatrix.map((row, idx) => (
                          <tr key={idx} className="align-top">
                            <td className="py-3 px-3 font-medium text-slate-900 dark:text-slate-100">
                              <div>{row.requirement}</div>
                              {row.category && (
                                <div className="text-[10px] uppercase tracking-wide text-slate-500 dark:text-slate-400 mt-0.5">
                                  {row.category}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-[11px] font-medium">
                              {row.priority === 'nice' ? (
                                <span className="text-slate-500 dark:text-slate-400">
                                  Nice (1×)
                                </span>
                              ) : row.priority === 'must' ? (
                                <span className="text-rose-700 dark:text-rose-400">
                                  Must (3×)
                                </span>
                              ) : (
                                <span className="text-slate-500 dark:text-slate-400">
                                  Standard
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span
                                className={`inline-block px-2 py-0.5 rounded font-medium border ${
                                  row.status === 'Strong Match'
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                                    : row.status === 'Partial'
                                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25'
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-slate-700 dark:text-slate-300 space-y-1">
                              <NeedInputText text={row.resume_evidence} />
                              {row.quoteVerified === true && (
                                <div className="text-[10px] font-medium text-emerald-700 dark:text-emerald-400">
                                  Verbatim quote verified in resume
                                </div>
                              )}
                              {row.quoteVerified === false &&
                                row.status === 'Gap' &&
                                row.notes.includes('does not mention the required skill/term') && (
                                  <div className="text-[10px] font-medium text-rose-700 dark:text-rose-400">
                                    Irrelevant quote downgraded to Gap
                                  </div>
                                )}
                              {row.quoteVerified === false &&
                                row.status === 'Gap' &&
                                row.notes.includes('Quote not found') && (
                                  <div className="text-[10px] font-medium text-rose-700 dark:text-rose-400">
                                    Unverified quote downgraded to Gap
                                  </div>
                                )}
                            </td>
                            <td className="py-3 px-3 text-slate-600 dark:text-slate-400">
                              <NeedInputText text={row.notes} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Strengths vs Risks */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2">
                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                      Standout Strengths
                    </h3>
                    <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      {selectedEval.strengths.map((s, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="text-emerald-500 mt-0.5">•</span>
                          <NeedInputText text={s} />
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-sm font-semibold text-rose-700 dark:text-rose-400">
                      Weaknesses & Recruiter Objections
                    </h3>
                    <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
                      {selectedEval.weaknessesAndRisks.map((w, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="text-rose-500 mt-0.5">•</span>
                          <NeedInputText text={w} />
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: Tailor Documents (Side-by-Side Workspace) */}
        {activeTab === 'tailor' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
            {draftCoverage && selectedEval?.atsCoverage && (
              <div className="no-print rounded-lg border border-sky-500/25 bg-sky-500/5 p-3 text-xs space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  JD wording: base résumé {selectedEval.atsCoverage.percentage}% → draft highlights {draftCoverage.percentage}% ({draftCoverage.matchedCount}/{draftCoverage.totalCount})
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  Same JD terms, excluding the cover letter and lines tagged [NEED INPUT]. Highlights are not a complete résumé; this is a wording check, not a new fit or ATS pass score. Verify every draft claim before submitting.
                </p>
              </div>
            )}
            <div className="no-print flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Tailored Resume & Cover Letter Workspace
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Side-by-side comparison against {activeBaseResume.fileName}. Unverified additions are tagged [NEED INPUT] for manual review. Fit remains the score of the evaluated base résumé, not the draft.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isTailorBusy}
                  onClick={() => onGenerateTailor(selectedJob.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  {isTailorBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileCheck2 className="w-3.5 h-3.5" />
                  )}
                  {isTailorBusy
                    ? 'Tailoring...'
                    : variantDraft
                      ? 'Regenerate Draft'
                      : 'Generate Tailored Docs'}
                </button>

                {variantDraft && (
                  <>
                    <button
                      type="button"
                      disabled={savingVariant}
                      onClick={handleSaveVariantDraft}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Save className="w-3.5 h-3.5" />
                      {savingVariant ? 'Saving...' : 'Save Edits'}
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        downloadMarkdownFile(
                          `${selectedJob.company.replace(/[^a-z0-9]+/gi, '_')}_${variantDraft.regionUsed}_Tailored.md`,
                          buildTailoredMarkdown(selectedJob, activeBaseResume, variantDraft)
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export MD
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        openPrintReadyHtmlDocument(
                          selectedJob,
                          activeBaseResume,
                          variantDraft
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Print HTML
                    </button>

                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print PDF
                    </button>
                  </>
                )}
              </div>
            </div>

            {variantSavedMsg && (
              <div className="no-print px-4 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                {variantSavedMsg}
              </div>
            )}

            {!variantDraft ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Generate a job-specific summary, reordered skills, rewritten bullets, and executive cover letter using your {selectedJob.activeRegion} base resume.
                </p>
                <button
                  type="button"
                  disabled={isTailorBusy}
                  onClick={() => onGenerateTailor(selectedJob.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
                >
                  <FileCheck2 className="w-3.5 h-3.5" />
                  Generate Tailored Documents
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {variantDraft.needInputCount > 0 && (
                  <div className="no-print px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-200">
                    <span className="font-mono font-semibold tabular-nums">
                      {variantDraft.needInputCount}
                    </span>{' '}
                    [NEED INPUT] marker(s) flagged below. Resolve or confirm these details inline before exporting.
                  </div>
                )}

                {/* Side-by-Side Comparison */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  {/* Left: Active Base Resume Reference */}
                  <div className="no-print space-y-2">
                    <div className="flex items-center justify-between">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Base Resume ({activeBaseResume.region}) Reference
                      </h3>
                      <span className="text-xs font-mono text-slate-500">
                        {activeBaseResume.fileName}
                      </span>
                    </div>
                    <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap max-h-[680px] overflow-y-auto leading-relaxed">
                      {activeBaseResume.markdownContent}
                    </pre>
                  </div>

                  {/* Right: Editable Tailored Variant */}
                  <div className="space-y-5">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Tailored Professional Summary
                        </label>
                      </div>
                      <textarea
                        rows={4}
                        value={variantDraft.tailoredSummary}
                        onChange={(e) =>
                          setVariantDraft({
                            ...variantDraft,
                            tailoredSummary: e.target.value,
                          })
                        }
                        className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-400">
                        <NeedInputText text={variantDraft.tailoredSummary} />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                        Prioritized Core Skills (one per line)
                      </label>
                      <textarea
                        rows={4}
                        value={variantDraft.prioritizedSkills.join('\n')}
                        onChange={(e) =>
                          setVariantDraft({
                            ...variantDraft,
                            prioritizedSkills: e.target.value.split('\n'),
                          })
                        }
                        className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                    </div>

                    <div className="space-y-3">
                      <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Rewritten Experience Bullets
                      </div>
                      {variantDraft.rewrittenBullets.map((b, idx) => (
                        <div
                          key={idx}
                          className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2"
                        >
                          <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                            {b.company_or_role}
                          </div>
                          <div className="text-xs text-slate-500 dark:text-slate-400">
                            Original: {b.original_bullet}
                          </div>
                          <textarea
                            rows={2}
                            value={b.tailored_bullet}
                            onChange={(e) => {
                              const next = [...variantDraft.rewrittenBullets];
                              next[idx] = { ...b, tailored_bullet: e.target.value };
                              setVariantDraft({
                                ...variantDraft,
                                rewrittenBullets: next,
                              });
                            }}
                            className="w-full p-2 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                          />
                          <div className="text-xs text-slate-600 dark:text-slate-300">
                            <NeedInputText text={b.tailored_bullet} />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
                        Cover Letter / Hiring Manager Note
                      </label>
                      <textarea
                        rows={8}
                        value={variantDraft.coverLetter}
                        onChange={(e) =>
                          setVariantDraft({
                            ...variantDraft,
                            coverLetter: e.target.value,
                          })
                        }
                        className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs sm:text-sm text-slate-900 dark:text-slate-100 leading-relaxed focus:outline-none focus:ring-2 focus:ring-sky-500"
                      />
                      <div className="mt-1.5 text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap">
                        <NeedInputText text={variantDraft.coverLetter} />
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 3: Prep Pack */}
        {activeTab === 'prep' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Interview & Architecture Study Prep Pack
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Unlocked for Shortlisted and Interviewing roles to drill weak gaps and defend resume wins.
                </p>
              </div>

              {prepEligible && (
                <button
                  type="button"
                  disabled={isPrepBusy}
                  onClick={() => onGeneratePrep(selectedJob.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                >
                  {isPrepBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BookOpen className="w-3.5 h-3.5" />
                  )}
                  {isPrepBusy
                    ? 'Generating Prep Pack...'
                    : selectedPrep
                      ? 'Refresh Prep Pack'
                      : 'Generate Prep Pack'}
                </button>
              )}
            </div>

            {!prepEligible ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Prep Pack generation is gated to Shortlisted or Interviewing roles (currently {selectedJob.status}).
                </p>
                <button
                  type="button"
                  onClick={() => onUpdateStatus(selectedJob.id, 'Shortlisted')}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
                >
                  Move to Shortlisted
                </button>
              </div>
            ) : !selectedPrep ? (
              <div className="py-12 text-center space-y-3">
                <p className="text-sm text-slate-500 dark:text-slate-400">
                  Generate targeted study gaps, Principal-level follow-up drills, and a custom system design prompt for {selectedJob.company}.
                </p>
                <button
                  type="button"
                  disabled={isPrepBusy}
                  onClick={() => onGeneratePrep(selectedJob.id)}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  Generate Prep Pack
                </button>
              </div>
            ) : (
              <div className="space-y-8">
                {/* Role-Specific Architecture Prompt */}
                <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="text-xs font-medium text-sky-600 dark:text-sky-400">
                    Role-Specific Architecture System Design Prompt
                  </div>
                  <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    {selectedPrep.architecturePrompt.title}
                  </h3>
                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                    {selectedPrep.architecturePrompt.scenario}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <div>
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        Key Design Constraints
                      </div>
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {selectedPrep.architecturePrompt.constraints.map((c, idx) => (
                          <li key={idx}>• {c}</li>
                        ))}
                      </ul>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">
                        Interviewer Rubric
                      </div>
                      <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300">
                        {selectedPrep.architecturePrompt.evaluation_rubric.map((r, idx) => (
                          <li key={idx}>• {r}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>

                {/* Weak Topics to Drill */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-amber-700 dark:text-amber-400">
                    Weak Topics to Drill
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {selectedPrep.weakTopics.map((wt, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5"
                      >
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {wt.topic}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {wt.gap_reason}
                        </p>
                        <div className="text-xs">
                          <span className="font-semibold text-slate-700 dark:text-slate-300">
                            Concepts:{' '}
                          </span>
                          <span className="text-slate-600 dark:text-slate-400">
                            {wt.key_concepts.join(' · ')}
                          </span>
                        </div>
                        <div className="space-y-1 pt-1">
                          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Practice Questions
                          </div>
                          {wt.practice_questions.map((q, qi) => (
                            <p key={qi} className="text-xs text-slate-600 dark:text-slate-300">
                              {qi + 1}. {q}
                            </p>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Strong Topics to Defend */}
                <div className="space-y-3">
                  <h3 className="text-sm font-semibold text-emerald-700 dark:text-emerald-400">
                    Strong Topics to Brush Up & Defend
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {selectedPrep.strongTopics.map((st, idx) => (
                      <div
                        key={idx}
                        className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2.5"
                      >
                        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                          {st.topic}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Win: {st.resume_win}
                        </p>
                        <p className="text-xs text-slate-700 dark:text-slate-300">
                          Defense: {st.defense_strategy}
                        </p>
                        <div className="space-y-1 pt-1">
                          <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                            Principal Deep-Dive Follow-Ups
                          </div>
                          {st.deep_dive_questions.map((q, qi) => (
                            <p key={qi} className="text-xs text-slate-600 dark:text-slate-300">
                              {qi + 1}. {q}
                            </p>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: Original JD */}
        {activeTab === 'jd' && (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Dedup Key: <span className="font-mono">{selectedJob.dedupKey}</span>
              </div>
              {safeUrl && (
                <button
                  type="button"
                  disabled={enrichingJobId === selectedJob.id}
                  onClick={async () => {
                    setJdFeedback(null);
                    const res = await onEnrichJobJd(selectedJob.id);
                    setJdFeedback({
                      jobId: selectedJob.id,
                      enriched: res.enriched,
                      note:
                        res.note ||
                        (res.enriched
                          ? 'Full job description fetched and saved.'
                          : 'Could not fetch full listing; kept existing JD snippet.'),
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
                >
                  {enrichingJobId === selectedJob.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  {enrichingJobId === selectedJob.id
                    ? 'Fetching Full JD...'
                    : 'Fetch Full JD from Link'}
                </button>
              )}
            </div>
            {jdFeedback && jdFeedback.jobId === selectedJob.id && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                  jdFeedback.enriched
                    ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300'
                }`}
              >
                {jdFeedback.note}
              </div>
            )}
            <pre className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm font-sans text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
              {selectedJob.rawJd}
            </pre>
          </div>
        )}
      </div>
    );
  }

  // Pipeline List View
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Job Tracker
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Filter saved jobs across your resume profiles, review fit scores, and open any role to tailor your resume or prepare for interviews.
        </p>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Profile Segmented Filter */}
          <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => setRegionFilter('ALL')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                regionFilter === 'ALL'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              All Profiles
            </button>
            {Array.from(
              new Set([
                ...resumes.map((r) => r.region),
                ...jobs.map((j) => j.activeRegion).filter(Boolean),
              ])
            ).map((reg) => {
              const matchedResume = resumes.find((r) => r.region === reg);
              const label = matchedResume
                ? getProfileDisplayLabel(matchedResume)
                : reg;
              return (
                <button
                  key={reg}
                  type="button"
                  onClick={() => setRegionFilter(reg)}
                  className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    regionFilter === reg
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end">
            <div className="relative min-w-[200px] max-w-xs w-full">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search title, company, city..."
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <select
              value={portalFilter}
              onChange={(e) => setPortalFilter(e.target.value as 'ALL' | JobPortal)}
              aria-label="Filter by source portal"
              className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value="ALL">All Portals</option>
              {ALL_PORTALS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>

            <select
              value={minScoreFilter}
              onChange={(e) => setMinScoreFilter(Number(e.target.value))}
              aria-label="Minimum fit score"
              className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200"
            >
              <option value={0}>Any Score</option>
              <option value={6}>Score &ge; 6.0</option>
              <option value={7}>Score &ge; 7.0</option>
              <option value={8}>Score &ge; 8.0</option>
            </select>
          </div>
        </div>

        {/* Status Segmented Bar */}
        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
          {(['ALL', ...ALL_STATUSES] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === st
                  ? 'bg-sky-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {st === 'ALL' ? 'All Statuses' : st}
            </button>
          ))}
        </div>
      </div>

      {/* Job Cards List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
        {filteredJobs.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-slate-400">
            No jobs match the active filters. Adjust filters or ingest a new job posting.
          </div>
        ) : (
          filteredJobs.map((job) => {
            const safeUrl = sanitizeExternalUrl(job.url);
            const isEvaluating =
              busyAction?.jobId === job.id && busyAction.type === 'eval';

            return (
              <div
                key={job.id}
                className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
              >
                <div className="min-w-0 space-y-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      onSelectJob(job.id);
                      setActiveTab('eval');
                    }}
                    className="text-left text-base font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors block truncate max-w-2xl"
                  >
                    {job.title}
                  </button>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {job.company}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{job.location}</span>
                    <span aria-hidden="true">·</span>
                    <span>{job.portal}</span>
                    {job.appliedAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-indigo-600 dark:text-indigo-400">
                          Applied {job.appliedAt.slice(0, 10)}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <RegionTag
                    region={job.activeRegion}
                    label={getProfileDisplayLabel(
                      resumes.find((r) => r.region === job.activeRegion),
                      job.activeRegion
                    )}
                    overridden={job.regionOverride}
                  />
                  <ScoreTag score={job.fitScore} verdict={job.verdict} />
                  {job.fitScore >= 0 && (
                    <DecisionTag
                      decision={deriveApplicationDecision({
                        score: job.fitScore,
                        verdict: job.verdict,
                        evidenceMatrix: currentEvaluation(job, resumes, evaluations[job.id])?.evidenceMatrix,
                        confidenceLevel: currentEvaluation(job, resumes, evaluations[job.id])?.confidenceLevel,
                      })}
                      href={safeUrl}
                    />
                  )}
                  <StatusTag status={job.status} />

                  <button
                    type="button"
                    disabled={isEvaluating}
                    onClick={() => {
                      onSelectJob(job.id);
                      if (job.fitScore < 0) {
                        void onEvaluateJob(job.id);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                  >
                    {isEvaluating ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    {job.fitScore < 0 ? 'Evaluate Fit' : 'Open Workspace'}
                  </button>

                  {safeUrl && (
                    <a
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      Original Link
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}

                  {job.status !== 'Applied' && (
                    <button
                      type="button"
                      onClick={() => onUpdateStatus(job.id, 'Applied')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Mark Applied
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
