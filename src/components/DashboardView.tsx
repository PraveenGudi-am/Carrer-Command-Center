import { ArrowUpRight, CheckCircle2, ExternalLink, FileText, PlusCircle, Sparkles } from 'lucide-react';
import { sanitizeExternalUrl } from '../lib/regionAndDedup.ts';
import {
  getProfileDisplayLabel,
  getResumeRoleTrack,
  getResumesGroupedByRegion,
} from '../lib/resumeGuards.ts';
import type { BaseResume, JobRecord, NavSection } from '../types.ts';
import { RegionTag, ScoreTag, StatusTag } from './StatusVisuals.tsx';

interface DashboardViewProps {
  jobs: JobRecord[];
  resumes: BaseResume[];
  onNavigate: (section: NavSection) => void;
  onSelectJob: (jobId: string) => void;
  onEvaluateJob: (jobId: string) => void;
  onMarkApplied: (jobId: string) => void;
  evaluatingJobId: string | null;
}

export function DashboardView({
  jobs,
  resumes,
  onNavigate,
  onSelectJob,
  onEvaluateJob,
  onMarkApplied,
  evaluatingJobId,
}: DashboardViewProps) {
  const evaluatedJobs = jobs.filter((j) => j.fitScore >= 0);
  const shortlistedCount = jobs.filter(
    (j) => j.status === 'Shortlisted' || j.status === 'Interviewing'
  ).length;
  const avgScore =
    evaluatedJobs.length > 0
      ? (
          evaluatedJobs.reduce((acc, j) => acc + j.fitScore, 0) /
          evaluatedJobs.length
        ).toFixed(1)
      : '—';

  const configuredCount = resumes.filter(
    (r) => r.sourceType !== 'seed' && r.markdownContent.trim().length > 0
  ).length;

  const getLabel = (code: string) => {
    const found = resumes.find((r) => r.region === code);
    return getProfileDisplayLabel(found, code);
  };

  const priorityJobs = [...jobs]
    .filter((j) => j.status === 'New' || j.status === 'Shortlisted' || j.status === 'Interviewing')
    .slice(0, 6);

  return (
    <div className="space-y-8">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
            Overview
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Match jobs against your own resume profiles, get honest Apply / Consider / Skip verdicts, and tailor cleanly.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('ingestion')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <PlusCircle className="w-4 h-4" />
            Add Jobs
          </button>
        </div>
      </div>

      {/* First-Time Onboarding Checklist when no resume is uploaded yet */}
      {configuredCount === 0 && (
        <div className="bg-sky-500/10 border border-sky-500/25 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Start by setting up your Resume Profiles
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Rename Profile 1 & Profile 2 for your target regions or role tracks (e.g., Germany / EU, India, US Remote, or Manager Track), upload your real resumes, and let AI suggest job-search keywords.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('resumes')}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            Set Up Resume Profiles
          </button>
        </div>
      )}

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Saved Jobs
          </div>
          <div className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {jobs.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {jobs.filter((j) => j.status === 'New').length} awaiting review
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Resume Profiles Ready
          </div>
          <div className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {configuredCount} <span className="text-slate-400 dark:text-slate-600">/</span> {resumes.length}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Kept separate per region or role
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Shortlisted & Interviewing
          </div>
          <div className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {shortlistedCount}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Interview prep ready
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Average Match Score
          </div>
          <div className="mt-2 text-3xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {avgScore}
            {avgScore !== '—' && (
              <span className="text-base font-normal text-slate-500 dark:text-slate-400">
                /10
              </span>
            )}
          </div>
          <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {evaluatedJobs.length} of {jobs.length} evaluated
          </div>
        </div>
      </div>

      {/* Resume Profiles Overview */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Your Resume Profiles
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Each job matches against one chosen profile so locations, work permits, and skills never mix.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('resumes')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
          >
            <FileText className="w-3.5 h-3.5" />
            Manage Profiles
          </button>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {getResumesGroupedByRegion(resumes).map(({ group, resumes: groupResumes }) => (
            <div key={group} className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {group}
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {groupResumes.length} role profile{groupResumes.length === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {groupResumes.map((resume) => {
                  const hasResume =
                    resume.sourceType !== 'seed' && resume.markdownContent.trim().length > 0;
                  const roleCount = jobs.filter((j) => j.activeRegion === resume.region).length;
                  return (
                    <div
                      key={resume.region}
                      className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {getResumeRoleTrack(resume)}
                        </span>
                        <RegionTag region={resume.region} label={resume.region} />
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        {roleCount} matched job{roleCount === 1 ? '' : 's'}
                      </div>
                      <div className="text-xs font-mono text-slate-600 dark:text-slate-300 truncate">
                        {hasResume ? resume.fileName : 'No resume uploaded yet'}
                      </div>
                      <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        {resume.headerLine || 'Header not set'}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Priority Review Queue */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Jobs to Review
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Evaluate new roles, check Strengths & Gaps, and tailor your resume before applying.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('pipeline')}
            className="inline-flex items-center gap-1 text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
          >
            View All ({jobs.length})
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {priorityJobs.length === 0 ? (
          <div className="p-8 text-center space-y-3">
            <p className="text-sm text-slate-500 dark:text-slate-400">
              No saved jobs yet. Import alert emails or paste a job description to see your first fit check.
            </p>
            <button
              type="button"
              onClick={() => onNavigate('ingestion')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-sm font-medium transition-colors"
            >
              Add First Job
            </button>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {priorityJobs.map((job) => {
              const safeHref = sanitizeExternalUrl(job.url);
              const isEvaluating = evaluatingJobId === job.id;

              return (
                <div
                  key={job.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectJob(job.id)}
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
                      label={getLabel(job.activeRegion)}
                      overridden={job.regionOverride}
                    />
                    <ScoreTag score={job.fitScore} verdict={job.verdict} />
                    <StatusTag status={job.status} />

                    {job.fitScore < 0 ? (
                      <button
                        type="button"
                        disabled={isEvaluating}
                        onClick={() => onEvaluateJob(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        {isEvaluating ? 'Evaluating...' : 'Evaluate Fit'}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onSelectJob(job.id)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                      >
                        Open Workspace
                      </button>
                    )}

                    {safeHref && (
                      <a
                        href={safeHref}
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
                        onClick={() => onMarkApplied(job.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition-colors whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Mark Applied
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
