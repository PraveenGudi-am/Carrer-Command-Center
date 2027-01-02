import type { AtsCoverage, ConfidenceLevel, EvidenceMatrixItem, FitVerdict } from '../types.ts';

export type ApplicationDecision = 'Apply' | 'Consider' | 'Skip';

export interface VerdictDetailsInput {
  score: number;
  verdict: FitVerdict;
  oneLineSummary?: string;
  strengths?: string[];
  weaknessesAndRisks?: string[];
  evidenceMatrix?: EvidenceMatrixItem[];
  atsCoverage?: AtsCoverage;
  confidenceLevel?: ConfidenceLevel;
}

export interface VerdictDetails {
  decision: ApplicationDecision | null;
  decisionTooltip: string;
  strengths: string[];
  gaps: string[];
  quickImprovement: string;
  worthIt: string;
}

const DECISION_TOOLTIPS: Record<ApplicationDecision, string> = {
  Apply: 'Strong evidence fit — worth applying. Check JD wording, mandatory requirements and eligibility first.',
  Consider: 'Worth pursuing — tailor your resume and bridge 1–2 focused gaps first.',
  Skip: 'Not relevant — too much new domain learning to justify the effort.',
};

export function getDecisionTooltip(decision: ApplicationDecision): string {
  return DECISION_TOOLTIPS[decision];
}

export function deriveApplicationDecision(input: {
  score: number;
  verdict: FitVerdict;
  evidenceMatrix?: EvidenceMatrixItem[];
  atsCoverage?: AtsCoverage;
  confidenceLevel?: ConfidenceLevel;
}): ApplicationDecision | null {
  const { score, verdict, evidenceMatrix } = input;
  if (
    !Number.isFinite(score) ||
    score < 0 ||
    verdict === 'Pending' ||
    verdict === 'Insufficient Evidence'
  ) {
    return null;
  }
  if (verdict === 'Not eligible' || verdict === 'Skip' || score < 5.0) {
    return 'Skip';
  }
  if (verdict === 'Strong Fit' && score >= 7.5) {
    if (input.confidenceLevel === 'partial_jd' || evidenceMatrix?.some((item) => item.priority === 'must' && item.status !== 'Strong Match')) return 'Consider';
    return 'Apply';
  }
  if (verdict === 'Stretch' && score >= 5.5) {
    return 'Consider';
  }
  if (verdict === 'Pivot Required') {
    const matrix = Array.isArray(evidenceMatrix) ? evidenceMatrix : [];
    if (score >= 5.0 && matrix.length >= 2) {
      const coveredCount = matrix.filter(
        (item) => item.status === 'Strong Match' || item.status === 'Partial'
      ).length;
      if (coveredCount / matrix.length >= 0.5) {
        return 'Consider';
      }
    }
    return 'Skip';
  }
  if (score >= 8.0) return 'Apply';
  if (score >= 5.5) return 'Consider';
  return 'Skip';
}

function cleanList(items: string[] | undefined, maxCount: number): string[] {
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxCount) break;
  }
  return out;
}

function shortenLabel(text: string): string {
  const cleaned = text
    .replace(/\[NEED INPUT\]/gi, '')
    .replace(/^no\s+/i, '')
    .replace(/^missing\s+/i, '')
    .replace(/\s+(?:preferred|required|mandatory)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= 72) return cleaned.replace(/[.;,]+$/, '');
  return `${cleaned.slice(0, 69).trimEnd()}...`;
}

export function buildVerdictDetails(input: VerdictDetailsInput): VerdictDetails {
  const decision = deriveApplicationDecision({
    score: input.score,
    verdict: input.verdict,
    evidenceMatrix: input.evidenceMatrix,
    confidenceLevel: input.confidenceLevel,
  });

  const matrix = Array.isArray(input.evidenceMatrix) ? input.evidenceMatrix : [];

  let strengths = cleanList(input.strengths, 3);
  if (strengths.length === 0 && matrix.length > 0) {
    strengths = cleanList(
      matrix
        .filter((item) => item.status === 'Strong Match')
        .map((item) => item.requirement),
      3
    );
  }

  let gaps = cleanList(input.weaknessesAndRisks, 3);
  if (gaps.length === 0 && matrix.length > 0) {
    gaps = cleanList(
      [
        ...matrix.filter((item) => item.status === 'Gap').map((item) => item.requirement),
        ...matrix.filter((item) => item.status === 'Partial').map((item) => item.requirement),
      ],
      3
    );
  }

  const topFocusItems = [
    ...matrix.filter((item) => item.status === 'Gap').map((item) => shortenLabel(item.requirement)),
    ...matrix.filter((item) => item.status === 'Partial').map((item) => shortenLabel(item.requirement)),
  ].filter(Boolean);
  const fallbackFocus = gaps.map(shortenLabel).filter(Boolean);
  const focusList = (topFocusItems.length > 0 ? topFocusItems : fallbackFocus).slice(0, 2);

  let quickImprovement = '';
  let worthIt = '';

  if (decision === 'Apply') {
    quickImprovement =
      focusList.length > 0
        ? `Sharpen your top matching bullets and add a brief, honest note addressing ${focusList.join(' and ')} before submitting.`
        : 'Lead with your closest measurable project outcomes and check the full posting before submitting.';
    worthIt = 'Yes — high-priority match for your profile.';
  } else if (decision === 'Consider') {
    quickImprovement =
      focusList.length > 0
        ? `Address ${focusList.join(' and ')} with a concrete example, brief cover note, or targeted prep before applying.`
        : 'Mirror the role’s core keywords truthfully in your summary and highlight transferable impact.';
    worthIt = input.confidenceLevel === 'partial_jd' ? 'Provisional — verify the full JD before deciding.' : 'Conditionally — worth applying if you address the highlighted gaps.';
  } else if (input.verdict === 'Not eligible') {
    quickImprovement =
      'Blocked by a hard eligibility requirement (work permit, location, or language). Skip tailoring unless you hold the required authorization or language level and add it explicitly to your resume.';
    worthIt = 'Not eligible — hard blocker prevents applying as currently listed.';
  } else if (decision === 'Skip') {
    quickImprovement =
      focusList.length > 0
        ? `Save your effort and skip heavy tailoring — only pursue if you plan to transition into ${focusList.join(' and ')}.`
        : 'Save your effort and skip this role in favor of positions closer to your core strengths.';
    worthIt = 'No — too far outside your core profile to justify the effort.';
  } else if (input.verdict === 'Insufficient Evidence') {
    quickImprovement = 'Paste the full job description (not just an email alert snippet) and re-evaluate to get a reliable score.';
    worthIt = 'Not enough information to score yet.';
  } else {
    quickImprovement = 'Run fit evaluation to generate tailored guidance.';
    worthIt = 'Pending evaluation.';
  }

  const coverage = input.atsCoverage;
  if ((decision === 'Apply' || decision === 'Consider') && coverage?.method === 'jd_requirements_v1') {
    const supported = coverage.supportedMissingKeywords || [];
    if (!coverage.totalCount) {
      quickImprovement = 'JD terminology coverage unavailable. Review the full requirements and evidence before applying. ' + quickImprovement;
    } else if (supported.length) {
      quickImprovement = `Tailor before applying: use the JD wording (${supported.slice(0, 3).join(', ')}) only where it accurately describes your existing experience. ` + quickImprovement;
    } else if (coverage.missingKeywords.length) {
      quickImprovement = 'Review missing JD terms against the evidence matrix. Add wording only for experience you actually have; do not keyword-stuff or invent qualifications. ' + quickImprovement;
    }
  }

  return {
    decision,
    decisionTooltip: decision ? getDecisionTooltip(decision) : 'Not evaluated yet',
    strengths,
    gaps,
    quickImprovement,
    worthIt,
  };
}
