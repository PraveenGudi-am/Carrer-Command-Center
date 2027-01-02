import type {
  AtsCoverage,
  ConfidenceLevel,
  EligibilityGate,
  EligibilityGates,
  EvidenceMatrixItem,
  FitVerdict,
  GateStatus,
  RequirementCategory,
  RequirementPriority,
  ScoreBreakdown,
  StoredRequirement,
} from '../types.ts';

export const SCORING_METHOD = 'deterministic_v3';
export const ATS_COVERAGE_METHOD = 'jd_requirements_v1';
export const MUST_HAVE_WEIGHT = 3;
export const NICE_TO_HAVE_WEIGHT = 1;
export const MUST_HAVE_GAP_CAP = 5.9;
export const ELIGIBILITY_FAIL_CAP = 5.9;
export const MIN_REQUIREMENTS_FOR_SCORE = 3;
export const FULL_JD_MIN_CHARS = 900;
export const PARTIAL_JD_MIN_CHARS = 450;

export type ExtractedRequirement = StoredRequirement;

export interface ClassifiedRequirementInput {
  requirement: string;
  priority: RequirementPriority;
  category: RequirementCategory;
  matchTerms?: string[];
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
  irrelevantQuotesCount: number;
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
  'expert', 'ability', 'deep', 'extensive', 'background', 'bonus', 'desirable', 'mandatory', 'core',
  'equivalent', 'minimum', 'preferred', 'plus',
]);

// Known short technical tokens (1-3 chars) allowed as standalone quotes & whole-word anchors.
const SHORT_TECH_SKILLS = new Set([
  'c', 'r', 'go', 'c++', 'c#', '.net', 'sql', 'aws', 'gcp', 'ai', 'ml', 'dl', 'rl', 'cv',
  'qa', 'ci', 'cd', 'ci/cd', 'ui', 'ux', 'k8s', 'llm', 'rag', 'ros', 'qnx', 'ecu', 'soc',
  'api', 'sdk', 'etl', 'nlp', 'iot', 'plc', 'can', 'lin', 'gpu', 'cpu', 'npu', 'cli', 'css',
  'php', 'jvm', 'ios', 'sap', 'crm', 'erp', 'b2b', 'b2c', 'sre', 'fde', 'js', 'ts', 'tf',
  'py', 'db', 'bi', 'os', 'vm', 'ip', 'gl', 'qt', 'v2x', 'dds', 'sql', 'xml', 'ssh', 'tls',
  'dns', 'vpn', 'iam', 'eks', 'gke', 'aks', 'ec2', 's3', 'arn', 'cdk', 'vpc', 'cdn', 'orm',
  'spa', 'ssr', 'pwa', 'tdd', 'bdd', 'ddd', 'oop', 'fp', 'hpc', 'mpi', 'vla', 'vlm', 'cnn',
  'rnn', 'gan', 'asr', 'tts', 'ocr', 'ner', 'rag', 'mcp', 'a2a',
]);

// Accepted domain synonyms for quote-relevance checks (never conflates Java with JavaScript!).
const SYNONYM_MAP: Record<string, string[]> = {
  kubernetes: ['k8s', 'eks', 'gke', 'aks', 'openshift'],
  k8s: ['kubernetes', 'eks', 'gke', 'aks'],
  aws: ['amazon web services', 'ec2', 's3', 'lambda', 'sagemaker', 'eks', 'ecs', 'bedrock'],
  gcp: ['google cloud', 'google cloud platform', 'bigquery', 'vertex ai', 'gke'],
  azure: ['microsoft azure', 'aks', 'azure openai', 'azure ml'],
  'c++': ['cpp', 'c++14', 'c++17', 'c++20', 'c++23'],
  cpp: ['c++', 'c++14', 'c++17', 'c++20', 'c++23'],
  'c#': ['csharp', 'dotnet', '.net'],
  csharp: ['c#', 'dotnet', '.net'],
  golang: ['go'],
  go: ['golang'],
  js: ['javascript'],
  javascript: ['js', 'ecmascript'],
  ts: ['typescript'],
  typescript: ['ts'],
  postgres: ['postgresql', 'psql'],
  postgresql: ['postgres', 'psql'],
  mongo: ['mongodb'],
  mongodb: ['mongo'],
  mysql: ['mariadb'],
  'ci/cd': ['cicd', 'github actions', 'gitlab ci', 'jenkins', 'circleci', 'continuous integration', 'continuous delivery'],
  cicd: ['ci/cd', 'github actions', 'gitlab ci', 'jenkins', 'continuous integration'],
  ml: ['machine learning'],
  'machine learning': ['ml'],
  ai: ['artificial intelligence', 'genai', 'generative ai', 'llm', 'machine learning', 'ml'],
  dl: ['deep learning', 'neural network', 'neural networks'],
  llm: ['large language model', 'large language models', 'llms', 'gpt', 'claude', 'gemini', 'llama', 'genai', 'generative ai'],
  llms: ['llm', 'large language model', 'large language models'],
  rag: ['retrieval augmented generation', 'retrieval-augmented generation', 'vector search', 'embeddings'],
  nlp: ['natural language processing'],
  cv: ['computer vision'],
  docker: ['container', 'containers', 'containerization', 'podman'],
  terraform: ['iac', 'infrastructure as code', 'opentofu'],
  sql: ['postgresql', 'postgres', 'mysql', 'tsql', 't-sql', 'pl/sql', 'sqlite', 'mssql', 'bigquery', 'snowflake', 'oracle sql'],
  autosar: ['classic autosar', 'adaptive autosar'],
  adas: ['autonomous driving', 'automated driving', 'ad/adas'],
  ros: ['ros2', 'ros 2'],
  ros2: ['ros', 'ros 2'],
  fastapi: ['fast api'],
  pytorch: ['torch'],
  tensorflow: ['tf'],
  react: ['reactjs', 'react.js'],
  node: ['nodejs', 'node.js'],
  'node.js': ['node', 'nodejs'],
  next: ['nextjs', 'next.js'],
  'next.js': ['next', 'nextjs'],
  german: ['deutsch'],
  deutsch: ['german'],
  english: ['englisch'],
  french: ['français', 'francais'],
};

const SENIORITY_INDICATORS = [
  'year', 'years', 'yr', 'yrs', 'decade', 'led', 'lead', 'leading', 'managed', 'managing',
  'mentored', 'mentor', 'scaled', 'headed', 'head', 'directed', 'director', 'principal',
  'staff', 'architect', 'vp', 'manager', 'team', 'engineers', 'organization', 'org',
];

const IMPACT_INDICATORS = [
  'reduced', 'increased', 'improved', 'saved', 'generated', 'launched', 'shipped',
  'delivered', 'deployed', 'achieved', 'cut', 'grew', 'revenue', 'latency', 'throughput',
  'cost', 'accuracy', 'uptime', 'sla', 'queries', 'users', 'customers', '%', '$', '€',
];

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Deterministic 32-bit FNV-1a hex hash of normalized JD text (zero deps, browser & Node safe).
 * Used to cache extracted Stage-A requirements and skip redundant LLM extraction on reruns.
 */
export function computeJdContentHash(rawJd: string): string {
  const norm = String(rawJd || '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
  let hash = 0x811c9dc5;
  for (let i = 0; i < norm.length; i += 1) {
    hash ^= norm.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `jd_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function deterministicVerdictForScore(score: number): Exclude<FitVerdict, 'Pending'> {
  if (score < 0) return 'Insufficient Evidence';
  if (score >= 8.0) return 'Strong Fit';
  if (score >= 6.0) return 'Stretch';
  if (score >= 3.5) return 'Pivot Required';
  return 'Skip';
}

/**
 * Normalizes text for whole-token matching while keeping technical symbols (C++, C#, .NET, CI/CD, Node.js).
 * Trailing sentence punctuation is stripped so "C++." or "SQL," match whole-word "C++" and "SQL".
 */
export function normalizeForQuoteMatch(text: string): string {
  const replaced = String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    // Keep letters, digits, +, #, ., /, and hyphen inside tokens; turn other punctuation into spaces
    .replace(/[^a-z0-9+#./-]+/g, ' ');

  return replaced
    .split(/\s+/)
    .map((tok) => {
      // Preserve leading dot ONLY for known dot-prefixed tech like .net
      const stripLeading = tok === '.net' ? tok : tok.replace(/^[./-]+/, '');
      // Strip trailing punctuation (keep trailing + and # for C++ and C#)
      return stripLeading.replace(/[./-]+$/g, '');
    })
    .filter(Boolean)
    .join(' ');
}

/**
 * Matches a normalized phrase on strict whole-token boundaries so "java" never matches "javascript",
 * "go" never matches "google", and "c++" / "c#" / "sql" / "aws" match cleanly.
 */
export function containsWholePhrase(normHaystack: string, normPhrase: string): boolean {
  if (!normHaystack || !normPhrase) return false;
  const paddedHaystack = ` ${normHaystack} `;
  const paddedPhrase = ` ${normPhrase} `;
  return paddedHaystack.includes(paddedPhrase);
}

function isShortKnownSkill(normToken: string): boolean {
  return SHORT_TECH_SKILLS.has(normToken);
}

/**
 * Verifies that a model-supplied resume quote actually appears in the full base resume text
 * using strict whole-word/token boundaries. Allows short known skills (e.g., "C++", "SQL", "AWS", "Go", "C", "R").
 */
export function verifyResumeQuote(quote: string, fullResumeText: string): boolean {
  const rawQuote = String(quote || '').trim();
  if (!rawQuote) return false;
  if (/^\[?need\s+input\]?$/i.test(rawQuote)) return false;
  if (/\[need\s+input\]/i.test(rawQuote)) return false;
  if (/^(?:none|n\/a|not\s+found|missing|absent|gap|no\s+evidence)$/i.test(rawQuote)) return false;

  const normResume = normalizeForQuoteMatch(fullResumeText);
  if (!normResume) return false;

  const normFullQuote = normalizeForQuoteMatch(rawQuote);
  if (!normFullQuote) return false;

  // Reject single tiny non-skill tokens (e.g. "a", "in", "or") while accepting short known tech skills ("c", "c++", "sql", "aws", "go", "r").
  if (normFullQuote.length < 4 && !isShortKnownSkill(normFullQuote)) {
    return false;
  }

  // Support ellipsis-separated segments; every meaningful segment (or short known tech skill) must exist on word boundaries.
  const segments = rawQuote
    .split(/\s*(?:\.{3,}|…)\s*/)
    .map(normalizeForQuoteMatch)
    .filter((s) => s.length >= 4 || isShortKnownSkill(s));

  if (segments.length === 0) return false;

  const allSegmentsExact = segments.every((seg) => containsWholePhrase(normResume, seg));
  if (allSegmentsExact) return true;

  // Short quotes (<= 3 words) require exact whole-phrase match — no fuzzy bypass.
  const words = normFullQuote.split(' ').filter(Boolean);
  if (words.length <= 3) {
    return containsWholePhrase(normResume, normFullQuote);
  }

  // Allow minor formatting drift for longer verbatim quotes: >= 85% of 3-grams must match on token boundaries.
  if (words.length >= 5) {
    const trigrams: string[] = [];
    for (let i = 0; i <= words.length - 3; i += 1) {
      trigrams.push(`${words[i]} ${words[i + 1]} ${words[i + 2]}`);
    }
    const matched = trigrams.filter((tg) => containsWholePhrase(normResume, tg)).length;
    if (matched / trigrams.length >= 0.85) {
      return true;
    }
  }

  return false;
}

/**
 * Extracts concrete anchor terms (skills, tech names, numbers, or Stage-A matchTerms) from a requirement.
 */
export function extractRequirementAnchors(
  requirement: string,
  extraTerms?: string[]
): string[] {
  const seen = new Set<string>();
  const anchors: string[] = [];

  const push = (raw: string) => {
    const norm = normalizeForQuoteMatch(raw);
    if (!norm || seen.has(norm)) return;
    if (STOP_WORDS.has(norm)) return;
    if (norm.length < 4 && !isShortKnownSkill(norm) && !/^\d/.test(norm)) return;
    seen.add(norm);
    anchors.push(norm);
  };

  if (Array.isArray(extraTerms)) {
    for (const term of extraTerms) push(term);
  }

  const normReq = normalizeForQuoteMatch(requirement);
  for (const tok of normReq.split(' ')) {
    if (!tok) continue;
    // Strip trailing "+" from numeric years like "10+" -> skip pure number as sole anchor unless paired with seniority check
    if (/^\d+\+?$/.test(tok)) continue;
    push(tok);
  }

  return anchors;
}

function termMatchesInQuote(normQuote: string, term: string): boolean {
  if (containsWholePhrase(normQuote, term)) return true;
  const syns = SYNONYM_MAP[term];
  if (syns) {
    for (const syn of syns) {
      const normSyn = normalizeForQuoteMatch(syn);
      if (normSyn && containsWholePhrase(normQuote, normSyn)) return true;
    }
  }
  return false;
}

/**
 * Deterministic relevance guard: prevents generic filler quotes like "for the team" or "worked on systems"
 * from proving unrelated requirements like "Rust expert", "Kubernetes lead", or "10 years Java".
 */
export function isQuoteRelevantToRequirement(params: {
  requirement: string;
  quote: string;
  category?: RequirementCategory;
  matchTerms?: string[];
}): boolean {
  const normQuote = normalizeForQuoteMatch(params.quote);
  if (!normQuote) return false;

  // Reject pure generic filler phrases even if they somehow contain a common word.
  const quoteWords = normQuote.split(' ').filter(Boolean);
  const meaningfulQuoteWords = quoteWords.filter(
    (w) => !STOP_WORDS.has(w) && (w.length >= 4 || isShortKnownSkill(w) || /^\d/.test(w))
  );
  if (meaningfulQuoteWords.length === 0) {
    return false;
  }

  const explicitAnchors = extractRequirementAnchors('', params.matchTerms).filter((term) => !['production', 'platform', 'architecture', 'enterprise', 'business'].includes(term));
  const anchors = explicitAnchors.length > 0 && (params.category === 'skills' || params.category === 'domain')
    ? explicitAnchors
    : extractRequirementAnchors(params.requirement, params.matchTerms);

  // If the requirement explicitly names specific anchors (e.g., "rust", "kubernetes", "java", "c++", "sql", "aws"),
  // at least one anchor (or accepted synonym) MUST appear as a whole word inside the quote.
  if (anchors.length > 0) {
    const matchedAnchorCount = anchors.filter((anchor) => termMatchesInQuote(normQuote, anchor)).length;
    if (matchedAnchorCount > 0) {
      return true;
    }

    // Special case: pure seniority requirement with no tech anchor that failed above (e.g. "10+ years leadership")
    if (params.category === 'seniority') {
      const hasSenioritySignal =
        /\b\d+\+?\s*(?:years?|yrs?)\b/i.test(params.quote) ||
        SENIORITY_INDICATORS.some((ind) => containsWholePhrase(normQuote, ind));
      if (hasSenioritySignal) return true;
    }

    // Special case: pure impact requirement with quantified outcome
    if (params.category === 'impact') {
      const hasImpactSignal =
        /\d+\s*%|\$\d|€\d/.test(params.quote) ||
        IMPACT_INDICATORS.some((ind) => containsWholePhrase(normQuote, ind));
      if (hasImpactSignal) return true;
    }

    return false;
  }

  // Fallback for rare requirements with zero extractable anchors: require seniority/impact/meaningful content.
  if (params.category === 'seniority') {
    return (
      /\b\d+\+?\s*(?:years?|yrs?)\b/i.test(params.quote) ||
      SENIORITY_INDICATORS.some((ind) => containsWholePhrase(normQuote, ind))
    );
  }
  return meaningfulQuoteWords.length >= 2;
}

/**
 * Classifies how reliable the job description input is BEFORE scoring.
 * Checks for real requirements content and text diversity — NOT just character length —
 * so repeated marketing filler over 900 chars is flagged as snippet_only.
 */
export function assessJdConfidence(rawJd: string, jdEnriched?: boolean): ConfidenceLevel {
  const cleaned = String(rawJd || '').trim();
  if (cleaned.length < PARTIAL_JD_MIN_CHARS) {
    return 'snippet_only';
  }

  const lower = cleaned.toLowerCase();
  const normalizedWords = normalizeForQuoteMatch(cleaned)
    .split(' ')
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const uniqueWords = new Set(normalizedWords);
  const uniqueRatio = normalizedWords.length > 0 ? uniqueWords.size / normalizedWords.length : 0;

  // Catch repeated marketing teasers / duplicated boilerplate paragraphs even if > 900 chars!
  if (uniqueWords.size < 25) {
    return 'snippet_only';
  }
  if (cleaned.length >= 600 && uniqueRatio < 0.32) {
    return 'snippet_only';
  }

  // Check for repeated identical lines (copy-pasted teaser spam).
  const nonEmptyLines = cleaned
    .split(/\n+/)
    .map((l) => l.trim().toLowerCase())
    .filter((l) => l.length >= 20);
  if (nonEmptyLines.length >= 4) {
    const uniqueLines = new Set(nonEmptyLines);
    if (uniqueLines.size / nonEmptyLines.length < 0.5) {
      return 'snippet_only';
    }
  }

  // Detect real job requirement / qualification signals (content-based, not length-based).
  let signalCount = 0;
  if (
    /\b(?:responsibilities|requirements|qualifications|what you(?:'|’)ll do|what you bring|your profile|who you are|must have|nice to have|required skills|preferred qualifications|key skills|minimum qualifications)\b/i.test(
      lower
    )
  ) {
    signalCount += 1;
  }
  if (/\b\d+\+?\s*(?:years?|yrs?)\b/i.test(lower)) {
    signalCount += 1;
  }
  if (
    /\b(?:experience (?:with|in)|proficiency in|hands-on|proven track record|deep expertise|familiarity with|strong knowledge|degree in|bachelor'?s|master'?s|fluent in|work authorization|sponsorship)\b/i.test(
      lower
    )
  ) {
    signalCount += 1;
  }
  const bulletCount = (cleaned.match(/^\s*(?:[-*•·]|\d+[.)])\s+\S+/gm) || []).length;
  if (bulletCount >= 3) {
    signalCount += 1;
  }

  const looksLikeAlertHeader =
    lower.startsWith('highlights:') ||
    lower.includes('from job alert') ||
    lower.includes('email alert snippet');

  if (looksLikeAlertHeader && signalCount < 2) {
    return 'snippet_only';
  }

  // Long marketing blurb with zero real requirement signals is STILL snippet_only!
  if (signalCount === 0) {
    return 'snippet_only';
  }

  // Real full JD requires >= 2 requirement signals plus healthy length (or enriched flag with real signals).
  if (signalCount >= 2 && (cleaned.length >= FULL_JD_MIN_CHARS || jdEnriched === true)) {
    return 'full_jd';
  }

  if (signalCount >= 1 && uniqueWords.size >= 35) {
    return 'partial_jd';
  }

  return 'snippet_only';
}

function normalizeGateStatus(raw: unknown): GateStatus {
  if (raw === 'pass' || raw === 'fail' || raw === 'unknown') return raw;
  return 'unknown';
}

function normalizeSingleGate(
  rawGate: Partial<EligibilityGate> | undefined,
  defaultReason: string,
  fullResumeText: string,
  rawJd: string
): EligibilityGate {
  const status = normalizeGateStatus(rawGate?.status);
  let reason = String(rawGate?.reason || defaultReason).trim().slice(0, 300);
  const quote = typeof rawGate?.quote === 'string' ? rawGate.quote.trim().slice(0, 300) : '';
  let quoteVerified: boolean | undefined;

  if (quote) {
    const inResume = verifyResumeQuote(quote, fullResumeText);
    const inJd = rawJd ? verifyResumeQuote(quote, rawJd) : false;
    quoteVerified = status === 'fail' ? inResume || inJd : inResume || inJd;
    if (!quoteVerified) {
      reason = `${reason} (Warning: cited quote was not found verbatim in resume or JD.)`.slice(0, 300);
    }
  }

  return {
    status,
    reason,
    ...(quote ? { quote, quoteVerified } : {}),
  };
}

export function normalizeEligibilityGates(
  raw?: Partial<EligibilityGates> | null,
  fullResumeText = '',
  rawJd = ''
): EligibilityGates {
  return {
    workPermit: normalizeSingleGate(
      raw?.workPermit,
      'Not specified in JD or full resume.',
      fullResumeText,
      rawJd
    ),
    location: normalizeSingleGate(
      raw?.location,
      'Not specified in JD or full resume.',
      fullResumeText,
      rawJd
    ),
    language: normalizeSingleGate(
      raw?.language,
      'No mandatory language requirement specified.',
      fullResumeText,
      rawJd
    ),
  };
}

/** Use the same input boundaries as the evaluator when checking saved evaluation provenance. */
export function evaluationResumeText(resume: { headerLine?: string; markdownContent?: string }): string {
  return `${resume.headerLine || ''}\n${(resume.markdownContent || '').slice(0, 50_000)}`;
}

export function evaluationJdHash(rawJd: string): string {
  return computeJdContentHash(rawJd.trim().slice(0, 30_000));
}

/**
 * Exact wording coverage of the rubric's JD-backed terminology, independent of evidence fit.
 * Synonyms absent from the posting may support fit, but are not counted as JD wording.
 * Count distinct terms once, including phrases; never mine the entire posting for frequent words.
 */
export function computeAtsCoverage(
  rawJd: string,
  fullResumeText: string,
  requirements: Array<StoredRequirement & { status?: EvidenceMatrixItem['status'] }>,
  sufficientEvidence = true
): AtsCoverage {
  const jdNorm = normalizeForQuoteMatch(rawJd);
  const resumeNorm = normalizeForQuoteMatch(fullResumeText);
  const genericStandalone = new Set(['production', 'platform', 'architecture', 'enterprise', 'business', 'internal', 'external']);
  const isJdTerm = (term: string) =>
    !genericStandalone.has(term) &&
    term.split(' ').some((word) => !STOP_WORDS.has(word) &&
      !/^\d+\+?$/.test(word) && (word.length >= 4 || isShortKnownSkill(word))) &&
    containsWholePhrase(jdNorm, term);
  const terms = new Map<string, boolean>();
  if (sufficientEvidence && resumeNorm) {
    for (const requirement of requirements) {
      const explicit = (requirement.matchTerms || []).map(normalizeForQuoteMatch).filter(isJdTerm);
      const candidates = explicit.length ? explicit :
        extractRequirementAnchors(requirement.requirement).filter(isJdTerm);
      const distinct = [...new Set(candidates)];
      // Do not separately reward a shorter sub-phrase of a more specific term in the same requirement.
      for (const term of distinct.filter((t) => !distinct.some((other) =>
        other !== t && containsWholePhrase(other, t)))) {
        // If a term appears in different requirements, only suggest rewording if every
        // associated requirement is supported by verified Strong Match evidence.
        terms.set(term, (terms.get(term) ?? true) && requirement.status === 'Strong Match');
      }
    }
  }
  const matchedKeywords = [...terms.keys()].filter((term) => containsWholePhrase(resumeNorm, term));
  const missingKeywords = [...terms.keys()].filter((term) => !containsWholePhrase(resumeNorm, term));
  const totalCount = terms.size;
  return {
    method: ATS_COVERAGE_METHOD,
    jdHash: evaluationJdHash(rawJd),
    resumeHash: computeJdContentHash(fullResumeText),
    matchedCount: matchedKeywords.length,
    totalCount,
    percentage: totalCount ? Math.round(matchedKeywords.length / totalCount * 100) : 0,
    matchedKeywords,
    missingKeywords,
    supportedMissingKeywords: missingKeywords.filter((term) => terms.get(term)),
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
 * 1. Verifies every claimed resume quote on whole-word boundaries against the FULL base resume text (allowing C++, SQL, AWS, Go, C, R).
 * 2. Verifies quote RELEVANCE to the specific requirement (skill/synonym must appear in quote — rejects "for the team").
 * 3. Returns Insufficient Evidence (-1) on snippet-only JDs, repeated marketing teasers, or < 3 extracted requirements.
 * 4. Calculates weighted score: 1 + 9 * (weightedMatches / totalWeight) with must = 3, nice = 1.
 * 5. Caps at 5.9 if ANY must-have requirement is a Gap.
 * 6. On ANY failed eligibility gate (workPermit, location, language): caps score at 5.9 and sets verdict to "Not eligible".
 * 7. Derives all other verdicts strictly from the final score (never from the model).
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
  const eligibilityGates = normalizeEligibilityGates(
    input.eligibilityGates,
    input.fullResumeText,
    input.rawJd
  );


  let verifiedQuotesCount = 0;
  let unverifiedQuotesCount = 0;
  let irrelevantQuotesCount = 0;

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
      const existsInResume = verifyResumeQuote(quote, input.fullResumeText);
      if (!existsInResume) {
        quoteVerified = false;
        unverifiedQuotesCount += 1;
        status = 'Gap';
        const downgradeNote = '[NEED INPUT] Quote not found verbatim in resume; counted as Gap.';
        notes = downgradeNote;
      } else {
        const isRelevant = isQuoteRelevantToRequirement({
          requirement: item.requirement,
          quote,
          category,
          matchTerms: item.matchTerms,
        });
        if (!isRelevant) {
          quoteVerified = false;
          irrelevantQuotesCount += 1;
          status = 'Gap';
          const downgradeNote =
            '[NEED INPUT] Quote exists in resume but does not mention the required skill/term; counted as Gap.';
          notes = downgradeNote;
        } else {
          quoteVerified = true;
          verifiedQuotesCount += 1;
        }
      }
    }

    return {
      requirement: String(item.requirement || '').trim(),
      priority,
      category,
      status,
      resume_evidence: status === 'Gap' ? '[NEED INPUT]' : quote,
      quoteVerified,
      notes,
    };
  });

  if (unverifiedQuotesCount > 0) {
    adjustments.push(
      `Downgraded ${unverifiedQuotesCount} unverified claim(s) to Gap (quote missing from resume)`
    );
  }
  if (irrelevantQuotesCount > 0) {
    adjustments.push(
      `Downgraded ${irrelevantQuotesCount} irrelevant quote(s) to Gap (quote did not match requirement skill/term)`
    );
  }

  const mustHaveGaps = evidenceMatrix
    .filter((m) => m.priority === 'must' && m.status === 'Gap')
    .map((m) => m.requirement);

  const scoreBreakdown = computeCategoryBreakdown(evidenceMatrix);
  const atsCoverage = computeAtsCoverage(
    input.rawJd, input.fullResumeText,
    input.classifiedItems.map((item, index) => ({ ...item, status: evidenceMatrix[index].status })),
    confidenceLevel !== 'snippet_only' && evidenceMatrix.length >= MIN_REQUIREMENTS_FOR_SCORE
  );

  // Return "Insufficient Evidence" instead of a misleading number when JD is snippet-only, teaser filler, or < 3 requirements.
  if (confidenceLevel === 'snippet_only' || evidenceMatrix.length < MIN_REQUIREMENTS_FOR_SCORE || !input.fullResumeText.trim()) {
    const reason = !input.fullResumeText.trim() ? 'No resume text available for scoring.' :
      confidenceLevel === 'snippet_only'
        ? 'Job description is a short alert snippet or marketing teaser — paste the full JD with real requirements to compute a reliable score.'
        : `Only ${evidenceMatrix.length} requirement(s) extracted (minimum ${MIN_REQUIREMENTS_FOR_SCORE} required for a score).`;
    adjustments.push(reason);
    return {
      score: -1,
      verdict: 'Insufficient Evidence',
      confidenceLevel,
      evidenceMatrix,
      mustHaveGaps,
      unverifiedQuotesCount,
      irrelevantQuotesCount,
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

  let verdict: Exclude<FitVerdict, 'Pending'>;
  if (failedGates.length > 0) {
    if (score > ELIGIBILITY_FAIL_CAP) {
      adjustments.push(
        `Capped ${score.toFixed(1)} → ${ELIGIBILITY_FAIL_CAP.toFixed(1)} due to failed eligibility gate(s): ${failedGates.join(', ')}`
      );
      score = ELIGIBILITY_FAIL_CAP;
    }
    adjustments.push(`Marked "Not eligible" due to failed eligibility gate(s): ${failedGates.join(', ')}`);
    verdict = 'Not eligible';
  } else {
    verdict = deterministicVerdictForScore(score);
  }

  return {
    score,
    verdict,
    confidenceLevel,
    evidenceMatrix,
    mustHaveGaps,
    unverifiedQuotesCount,
    irrelevantQuotesCount,
    verifiedQuotesCount,
    weightedMatchRatio,
    scoreBreakdown,
    atsCoverage,
    eligibilityGates,
    adjustments,
    calibrationNote: adjustments.join('; '),
  };
}

/** Incomplete provider output is an evaluation error, not evidence that a candidate lacks a skill. */
export function hasCompleteClassification(items: unknown, count: number): boolean {
  if (!Array.isArray(items) || items.length !== count) return false;
  const ids = new Set<number>();
  for (const item of items) {
    if (!item || !Number.isInteger(item.id) || item.id < 1 || item.id > count || ids.has(item.id) ||
        !['Strong Match', 'Partial', 'Gap'].includes(item.status) ||
        typeof item.resume_quote !== 'string' || typeof item.notes !== 'string') return false;
    ids.add(item.id);
  }
  return ids.size === count;
}

/** Generate the headline from the same calibrated matrix as the number. */
export function summarizeCalibratedFit(result: DeterministicScoreOutput): string {
  const strong = result.evidenceMatrix.filter((m) => m.status === 'Strong Match').length;
  const partial = result.evidenceMatrix.filter((m) => m.status === 'Partial').length;
  const gap = result.evidenceMatrix.length - strong - partial;
  return `${result.verdict}: ${strong} strong, ${partial} partial and ${gap} missing requirement(s).` +
    (result.mustHaveGaps.length ? ` ${result.mustHaveGaps.length} mandatory gap(s).` : '') +
    (result.verdict === 'Not eligible' ? ' Confirm the eligibility blocker before applying.' : '');
}
