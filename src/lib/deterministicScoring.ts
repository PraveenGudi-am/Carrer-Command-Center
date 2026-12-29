import type {
  AtsCoverage,
  ConfidenceLevel,
  EligibilityGates,
  EvidenceMatrixItem,
  FitVerdict,
  GateStatus,
  RequirementCategory,
  RequirementPriority,
  ScoreBreakdown,
} from '../types.ts';

export const MUST_HAVE_WEIGHT = 3;
export const NICE_TO_HAVE_WEIGHT = 1;
export const MUST_HAVE_GAP_CAP = 5.9;
export const ELIGIBILITY_FAIL_CAP = 5.9;
export const MIN_REQUIREMENTS_FOR_SCORE = 3;
export const FULL_JD_MIN_CHARS = 900;
export const PARTIAL_JD_MIN_CHARS = 450;

export interface ExtractedRequirement {
  requirement: string;
  priority: RequirementPriority;
  category: RequirementCategory;
}

export interface ClassifiedRequirementInput {
  requirement: string;
  priority: RequirementPriority;
  category: RequirementCategory;
  status: 'Strong Match' | 'Partial' | 'Gap';
  resume_quote: string;
  notes: string;
}

export interface DeterministicScoreOutput {
  score: number; // -1 for Insufficient Evidence, else 1.0..10.0
  verdict: Exclude<FitVerdict, 'Pending'>;
  confidenceLevel: ConfidenceLevel;
  evidenceMatrix: EvidenceMatrixItem[];
  mustHaveGaps: string[];
  unverifiedQuotesCount: number;
  verifiedQuotesCount: number;
  weightedMatchRatio: number;
  scoreBreakdown: ScoreBreakdown;
  atsCoverage: AtsCoverage;
  eligibilityGates: EligibilityGates;
  adjustments: string[];
  calibrationNote: string;
}

const STOP_WORDS = new Set([
  'about', 'above', 'across', 'after', 'again', 'against', 'along', 'already', 'also', 'always',
  'among', 'another', 'apply', 'around', 'because', 'become', 'before', 'being', 'below', 'between',
  'both', 'build', 'building', 'built', 'candidate', 'career', 'company', 'could', 'create', 'current',
  'degree', 'deliver', 'delivered', 'delivery', 'demonstrated', 'design', 'developing', 'development',
  'different', 'drive', 'driven', 'during', 'each', 'either', 'enable', 'engineer', 'engineering',
  'ensure', 'environment', 'equal', 'every', 'excellent', 'experience', 'experienced', 'expertise',
  'familiar', 'familiarity', 'field', 'following', 'from', 'full', 'functional', 'future', 'good',
  'great', 'hands', 'have', 'having', 'help', 'high', 'highly', 'hiring', 'ideal', 'impact', 'including',
  'industry', 'into', 'jobs', 'join', 'just', 'knowledge', 'large', 'lead', 'leading', 'least', 'level',
  'like', 'looking', 'make', 'making', 'manage', 'management', 'managing', 'many', 'more', 'most',
  'must', 'need', 'needs', 'nice', 'offer', 'only', 'open', 'opportunity', 'other', 'others', 'over',
  'part', 'partner', 'passionate', 'people', 'plus', 'position', 'possible', 'preferred', 'problem',
  'problems', 'process', 'processes', 'product', 'products', 'professional', 'proficiency', 'project',
  'projects', 'proven', 'qualification', 'qualifications', 'quality', 'related', 'relevant', 'remote',
  'required', 'requirement', 'requirements', 'responsibilities', 'responsibility', 'results', 'right',
  'role', 'roles', 'same', 'scale', 'seeking', 'self', 'senior', 'should', 'similar', 'skills', 'solid',
  'solution', 'solutions', 'some', 'solving', 'strong', 'success', 'successful', 'such', 'support',
  'systems', 'take', 'team', 'teams', 'technical', 'technology', 'technologies', 'than', 'that', 'their',
  'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'time', 'together', 'tools',
  'track', 'understanding', 'using', 'very', 'want', 'well', 'what', 'when', 'where', 'which', 'while',
  'will', 'with', 'within', 'without', 'work', 'working', 'world', 'would', 'year', 'years', 'your',
]);

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function deterministicVerdictForScore(score: number): Exclude<FitVerdict, 'Pending'> {
  if (score < 0) return 'Insufficient Evidence';
  if (score >= 8.0) return 'Strong Fit';
  if (score >= 6.0) return 'Stretch';
  if (score >= 3.5) return 'Pivot Required';
  return 'Skip';
}

export function normalizeForQuoteMatch(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[^a-z0-9+#./]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Verifies that a model-supplied resume quote actually appears in the full base resume text.
 * Rejects empty strings, [NEED INPUT] markers, ellipses-only snippets, or fabricated claims.
 */
export function verifyResumeQuote(quote: string, fullResumeText: string): boolean {
  const rawQuote = String(quote || '').trim();
  if (!rawQuote || rawQuote.length < 4) return false;
  if (/^\[?need\s+input\]?$/i.test(rawQuote)) return false;
  if (/\[need\s+input\]/i.test(rawQuote)) return false;
  if (/^(?:none|n\/a|not\s+found|missing|absent|gap|no\s+evidence)/i.test(rawQuote)) return false;

  const normResume = normalizeForQuoteMatch(fullResumeText);
  if (!normResume) return false;

  // Support quoted segments split by "..." ellipsis — every meaningful segment (>= 12 chars or >= 2 tokens) must exist.
  const segments = rawQuote
    .split(/\s*(?:\.{3,}|…)\s*/)
    .map(normalizeForQuoteMatch)
    .filter((s) => s.length >= 4);

  if (segments.length === 0) return false;

  const allSegmentsExact = segments.every((seg) => normResume.includes(seg));
  if (allSegmentsExact) return true;

  // Single short token/phrase check: require exact match if short (<= 3 words) so single buzzwords cannot fake context.
  const normQuote = normalizeForQuoteMatch(rawQuote);
  const words = normQuote.split(' ').filter(Boolean);
  if (words.length <= 3) {
    return normResume.includes(normQuote);
  }

  // Allow minor punctuation/formatting drift for longer verbatim quotes: >= 85% of unique 3-grams must match in resume.
  if (words.length >= 5) {
    const trigrams: string[] = [];
    for (let i = 0; i <= words.length - 3; i += 1) {
      trigrams.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    }
    const matched = trigrams.filter((tg) => normResume.includes(tg)).length;
    if (matched / trigrams.length >= 0.85) {
      return true;
    }
  }

  return false;
}

/**
 * Classifies how reliable the job description input is before scoring.
 */
export function assessJdConfidence(rawJd: string, jdEnriched?: boolean): ConfidenceLevel {
  const cleaned = String(rawJd || '').trim();
  if (cleaned.length < PARTIAL_JD_MIN_CHARS) {
    return 'snippet_only';
  }
  const lower = cleaned.toLowerCase();
  const looksLikeAlertSnippet =
    cleaned.length < FULL_JD_MIN_CHARS &&
    (lower.startsWith('highlights:') ||
      lower.includes('from job alert') ||
      lower.includes('email alert snippet') ||
      (!jdEnriched && !/\b(?:responsibilities|requirements|qualifications|what you(?:'|’)ll do|your profile|who you are|must have)\b/i.test(cleaned)));
  if (looksLikeAlertSnippet) {
    return 'snippet_only';
  }
  if (cleaned.length >= FULL_JD_MIN_CHARS || jdEnriched === true) {
    return 'full_jd';
  }
  return 'partial_jd';
}

function normalizeGateStatus(raw: unknown): GateStatus {
  if (raw === 'pass' || raw === 'fail' || raw === 'unknown') return raw;
  return 'unknown';
}

export function normalizeEligibilityGates(raw?: Partial<EligibilityGates> | null): EligibilityGates {
  return {
    workPermit: {
      status: normalizeGateStatus(raw?.workPermit?.status),
      reason: String(raw?.workPermit?.reason || 'Not specified in JD or profile header.').trim().slice(0, 300),
    },
    location: {
      status: normalizeGateStatus(raw?.location?.status),
      reason: String(raw?.location?.reason || 'Not specified in JD or profile header.').trim().slice(0, 300),
    },
    language: {
      status: normalizeGateStatus(raw?.language?.status),
      reason: String(raw?.language?.reason || 'No mandatory language requirement specified.').trim().slice(0, 300),
    },
  };
}

/**
 * Extracts significant technical/domain keywords from the JD and measures verbatim coverage in the resume.
 */
export function computeAtsCoverage(rawJd: string, fullResumeText: string): AtsCoverage {
  const jdClean = String(rawJd || '')
    .toLowerCase()
    .replace(/[^a-z0-9+#.-]+/g, ' ');
  const resumeNorm = ` ${String(fullResumeText || '').toLowerCase().replace(/[^a-z0-9+#.-]+/g, ' ')} `;

  const freq = new Map<string, number>();
  for (const rawTok of jdClean.split(/\s+/)) {
    const tok = rawTok.replace(/^[.-]+|[.-]+$/g, '');
    if (tok.length < 2) continue;
    if (/^\d+$/.test(tok)) continue;
    if (STOP_WORDS.has(tok)) continue;
    // Keep short tokens only if they look like technical acronyms/languages (c++, c#, go, ml, ai, qa, ci, cd, ui, ux, sql, aws, gcp, llm, rag, ros, qnx, ecu, soc, k8s)
    const isShortTech =
      tok.length <= 3 &&
      /^(?:c\+\+|c#|go|ai|ml|dl|rl|cv|qa|ci|cd|ui|ux|sql|aws|gcp|llm|rag|ros|qnx|ecu|soc|k8s|api|sdk|etl|nlp|llm|iot|plc|can|lin|gpu|cpu|npu|sdk|cli|css|php|jvm|ios|sap|crm|erp|b2b|b2c|sre|dev|ops|fde)$/.test(
        tok
      );
    if (tok.length < 4 && !isShortTech) continue;
    freq.set(tok, (freq.get(tok) || 0) + 1);
  }

  const rankedTerms = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)
    .slice(0, 45)
    .map(([term]) => term);

  if (rankedTerms.length === 0) {
    return {
      matchedCount: 0,
      totalCount: 0,
      percentage: 0,
      matchedKeywords: [],
      missingKeywords: [],
    };
  }

  const matchedKeywords: string[] = [];
  const missingKeywords: string[] = [];
  for (const term of rankedTerms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
    if (regex.test(resumeNorm)) {
      matchedKeywords.push(term);
    } else {
      missingKeywords.push(term);
    }
  }

  return {
    matchedCount: matchedKeywords.length,
    totalCount: rankedTerms.length,
    percentage: Math.round((matchedKeywords.length / rankedTerms.length) * 100),
    matchedKeywords: matchedKeywords.slice(0, 25),
    missingKeywords: missingKeywords.slice(0, 25),
  };
}

function computeCategoryBreakdown(matrix: EvidenceMatrixItem[]): ScoreBreakdown {
  const categories: RequirementCategory[] = ['skills', 'domain', 'seniority', 'recency', 'impact'];
  const out: ScoreBreakdown = {
    skills: null,
    domain: null,
    seniority: null,
    recency: null,
    impact: null,
  };

  for (const cat of categories) {
    const items = matrix.filter((m) => m.category === cat);
    if (items.length === 0) continue;
    let earned = 0;
    let total = 0;
    for (const item of items) {
      const w = item.priority === 'nice' ? NICE_TO_HAVE_WEIGHT : MUST_HAVE_WEIGHT;
      total += w;
      if (item.status === 'Strong Match') earned += w;
      else if (item.status === 'Partial') earned += w * 0.5;
    }
    out[cat] = total > 0 ? round1(clamp(1 + 9 * (earned / total), 1.0, 10.0)) : null;
  }
  return out;
}

/**
 * Pure deterministic scoring engine:
 * "Let the model classify, and let code score."
 * 1. Verifies every claimed resume quote verbatim against the FULL base resume text.
 * 2. Downgrades unverified Strong Match / Partial claims to Gap.
 * 3. Returns Insufficient Evidence (-1) on snippet-only JDs or < 3 extracted requirements.
 * 4. Calculates weighted score: 1 + 9 * (weightedMatches / totalWeight) with must = 3, nice = 1.
 * 5. Caps at 5.9 if ANY must-have requirement is a Gap OR any eligibility gate fails.
 * 6. Derives the verdict strictly from the final score (never from the model).
 */
export function computeDeterministicEvaluation(input: {
  rawJd: string;
  fullResumeText: string;
  jdEnriched?: boolean;
  classifiedItems: ClassifiedRequirementInput[];
  eligibilityGates?: Partial<EligibilityGates> | null;
}): DeterministicScoreOutput {
  const adjustments: string[] = [];
  const confidenceLevel = assessJdConfidence(input.rawJd, input.jdEnriched);
  const eligibilityGates = normalizeEligibilityGates(input.eligibilityGates);
  const atsCoverage = computeAtsCoverage(input.rawJd, input.fullResumeText);

  let verifiedQuotesCount = 0;
  let unverifiedQuotesCount = 0;

  const evidenceMatrix: EvidenceMatrixItem[] = (input.classifiedItems || []).map((item) => {
    const priority: RequirementPriority = item.priority === 'nice' ? 'nice' : 'must';
    const category: RequirementCategory =
      item.category === 'skills' ||
      item.category === 'domain' ||
      item.category === 'seniority' ||
      item.category === 'recency' ||
      item.category === 'impact'
        ? item.category
        : 'skills';

    let status: EvidenceMatrixItem['status'] =
      item.status === 'Strong Match' || item.status === 'Partial' || item.status === 'Gap'
        ? item.status
        : 'Gap';
    const quote = String(item.resume_quote || '').trim();
    let notes = String(item.notes || '').trim();
    let quoteVerified = false;

    if (status !== 'Gap') {
      if (verifyResumeQuote(quote, input.fullResumeText)) {
        quoteVerified = true;
        verifiedQuotesCount += 1;
      } else {
        quoteVerified = false;
        unverifiedQuotesCount += 1;
        status = 'Gap';
        const downgradeNote = '[NEED INPUT] Quote not found verbatim in resume; counted as Gap.';
        notes = notes ? `${downgradeNote} ${notes}` : downgradeNote;
      }
    }

    return {
      requirement: String(item.requirement || '').trim(),
      priority,
      category,
      status,
      resume_evidence: status === 'Gap' ? (quoteVerified ? quote : '[NEED INPUT]') : quote,
      quoteVerified,
      notes,
    };
  });

  if (unverifiedQuotesCount > 0) {
    adjustments.push(
      `Downgraded ${unverifiedQuotesCount} unverified claim(s) to Gap (quote missing from resume)`
    );
  }

  const mustHaveGaps = evidenceMatrix
    .filter((m) => m.priority === 'must' && m.status === 'Gap')
    .map((m) => m.requirement);

  const scoreBreakdown = computeCategoryBreakdown(evidenceMatrix);

  // Return "Insufficient Evidence" instead of a misleading number when JD is snippet-only or too short to extract >= 3 requirements.
  if (confidenceLevel === 'snippet_only' || evidenceMatrix.length < MIN_REQUIREMENTS_FOR_SCORE) {
    const reason =
      confidenceLevel === 'snippet_only'
        ? 'Job description is a short alert snippet — paste the full JD to compute a reliable score.'
        : `Only ${evidenceMatrix.length} requirement(s) extracted (minimum ${MIN_REQUIREMENTS_FOR_SCORE} required for a score).`;
    adjustments.push(reason);
    return {
      score: -1,
      verdict: 'Insufficient Evidence',
      confidenceLevel,
      evidenceMatrix,
      mustHaveGaps,
      unverifiedQuotesCount,
      verifiedQuotesCount,
      weightedMatchRatio: 0,
      scoreBreakdown,
      atsCoverage,
      eligibilityGates,
      adjustments,
      calibrationNote: adjustments.join('; '),
    };
  }

  let weightedEarned = 0;
  let totalWeight = 0;
  for (const item of evidenceMatrix) {
    const w = item.priority === 'nice' ? NICE_TO_HAVE_WEIGHT : MUST_HAVE_WEIGHT;
    totalWeight += w;
    if (item.status === 'Strong Match') weightedEarned += w;
    else if (item.status === 'Partial') weightedEarned += w * 0.5;
  }

  const weightedMatchRatio = totalWeight > 0 ? weightedEarned / totalWeight : 0;
  let score = round1(clamp(1 + 9 * weightedMatchRatio, 1.0, 10.0));

  if (mustHaveGaps.length > 0 && score > MUST_HAVE_GAP_CAP) {
    adjustments.push(
      `Capped ${score.toFixed(1)} → ${MUST_HAVE_GAP_CAP.toFixed(1)} because ${mustHaveGaps.length} must-have requirement(s) are Gaps`
    );
    score = MUST_HAVE_GAP_CAP;
  }

  const failedGates: string[] = [];
  if (eligibilityGates.workPermit.status === 'fail') failedGates.push('work permit');
  if (eligibilityGates.location.status === 'fail') failedGates.push('location');
  if (eligibilityGates.language.status === 'fail') failedGates.push('language');
  if (failedGates.length > 0 && score > ELIGIBILITY_FAIL_CAP) {
    adjustments.push(
      `Capped ${score.toFixed(1)} → ${ELIGIBILITY_FAIL_CAP.toFixed(1)} due to failed eligibility gate(s): ${failedGates.join(', ')}`
    );
    score = ELIGIBILITY_FAIL_CAP;
  }

  const verdict = deterministicVerdictForScore(score);

  return {
    score,
    verdict,
    confidenceLevel,
    evidenceMatrix,
    mustHaveGaps,
    unverifiedQuotesCount,
    verifiedQuotesCount,
    weightedMatchRatio,
    scoreBreakdown,
    atsCoverage,
    eligibilityGates,
    adjustments,
    calibrationNote: adjustments.join('; '),
  };
}
