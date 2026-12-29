import { ExternalLink } from 'lucide-react';
import { getScoreTone } from '../lib/evaluationLogic.ts';
import { getDecisionTooltip, type ApplicationDecision } from '../lib/verdictDetails.ts';
import type { FitVerdict, JobStatus, RegionCode } from '../types.ts';

const PROFILE_TAG_STYLES = [
  'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
  'bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25',
  'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
] as const;

function pickProfileTagStyle(region: RegionCode): string {
  if (region === 'GER' || region === 'P1') return PROFILE_TAG_STYLES[0];
  if (region === 'IND' || region === 'P2') return PROFILE_TAG_STYLES[1];
  let hash = 0;
  for (let i = 0; i < region.length; i += 1) {
    hash = (hash * 31 + region.charCodeAt(i)) % PROFILE_TAG_STYLES.length;
  }
  return PROFILE_TAG_STYLES[Math.abs(hash) % PROFILE_TAG_STYLES.length];
}

export function RegionTag({
  region,
  label,
  overridden = false,
}: {
  region: RegionCode;
  label?: string;
  overridden?: boolean;
}) {
  const display = label?.trim() || (region === 'P1' ? 'Profile 1' : region === 'P2' ? 'Profile 2' : region);
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border ${pickProfileTagStyle(region)}`}
      title={overridden ? 'Manually selected resume profile' : 'Auto-matched resume profile'}
    >
      {display}
      {overridden ? ' (Manual)' : ''}
    </span>
  );
}

export function ScoreTag({
  score,
  verdict,
}: {
  score: number;
  verdict: FitVerdict;
}) {
  const toneKey = getScoreTone(score, verdict);
  if (toneKey === 'neutral') {
    const isInsufficient = verdict === 'Insufficient Evidence';
    return (
      <span
        className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-mono tabular-nums whitespace-nowrap shrink-0 border ${
          isInsufficient
            ? 'border-amber-500/30 text-amber-700 dark:text-amber-300 bg-amber-500/10'
            : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/60'
        }`}
        title={isInsufficient ? 'Job description is too short to produce a reliable score' : undefined}
      >
        {isInsufficient ? 'Not enough info' : 'Unevaluated'}
      </span>
    );
  }

  const toneMap = {
    positive:
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    warning:
      'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25',
    negative:
      'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
  } as const;
  const tone = toneMap[toneKey];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-mono tabular-nums font-medium whitespace-nowrap shrink-0 border ${tone}`}
    >
      <span>{score.toFixed(1)}/10</span>
      <span aria-hidden="true">·</span>
      <span className="font-sans">{verdict}</span>
    </span>
  );
}

export function DecisionTag({
  decision,
  href,
}: {
  decision: ApplicationDecision | null;
  href?: string | null;
}) {
  if (!decision) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400 bg-slate-100 dark:bg-slate-800/60">
        —
      </span>
    );
  }

  const styles: Record<ApplicationDecision, string> = {
    Apply:
      'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    Consider:
      'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    Skip:
      'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
  };

  if (href && (decision === 'Apply' || decision === 'Consider')) {
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        title={`${getDecisionTooltip(decision)} Open job listing.`}
        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 border transition-opacity hover:opacity-80 focus:outline-none focus:ring-2 focus:ring-sky-500 ${styles[decision]}`}
      >
        <span>{decision}</span>
        <ExternalLink className="w-3 h-3 shrink-0" />
      </a>
    );
  }

  return (
    <span
      title={getDecisionTooltip(decision)}
      className={`inline-flex items-center px-2.5 py-0.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 border cursor-help ${styles[decision]}`}
    >
      {decision}
    </span>
  );
}

export function StatusTag({ status }: { status: JobStatus }) {
  const styles: Record<JobStatus, string> = {
    New: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700',
    Shortlisted:
      'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25',
    Applied:
      'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25',
    Interviewing:
      'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
    Rejected:
      'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25',
    Skipped:
      'bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-500 border-slate-200 dark:border-slate-800',
  };

  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border ${styles[status]}`}
    >
      {status}
    </span>
  );
}
