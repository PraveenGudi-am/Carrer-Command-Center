export type RegionCode = string;

export type JobPortal =
  | 'LinkedIn'
  | 'Indeed'
  | 'Naukri'
  | 'Foundit'
  | 'StepStone'
  | 'XING'
  | 'Glassdoor'
  | 'Instahyre'
  | 'Company Portal'
  | 'Other';

export type JobStatus =
  | 'New'
  | 'Shortlisted'
  | 'Applied'
  | 'Interviewing'
  | 'Rejected'
  | 'Skipped';

export type FitVerdict =
  | 'Pending'
  | 'Strong Fit'
  | 'Stretch'
  | 'Pivot Required'
  | 'Skip';

export type IngestSource =
  | 'manual'
  | 'gmail_paste'
  | 'gmail_oauth'
  | 'webhook'
  | 'seed';

export interface BaseResume {
  id: string;
  ownerId: string;
  region: RegionCode;
  label?: string;
  regionGroup?: string;
  roleTrack?: string;
  routingKeywords?: string[];
  fileName: string;
  headerLine: string;
  markdownContent: string;
  sourceType: 'markdown' | 'pdf_extracted' | 'seed';
  updatedAtIso?: string;
}

export interface JobRecord {
  id: string;
  ownerId: string;
  title: string;
  company: string;
  location: string;
  portal: JobPortal;
  url: string;
  normalizedUrl: string;
  dedupKey: string;
  detectedRegion: RegionCode;
  activeRegion: RegionCode;
  regionOverride: boolean;
  rawJd: string;
  status: JobStatus;
  fitScore: number; // -1 when unevaluated, 1..10 when evaluated
  verdict: FitVerdict;
  appliedAt: string; // empty string if not applied, ISO date string otherwise
  ingestedVia: IngestSource;
  createdAtIso?: string;
  updatedAtIso?: string;
}

export interface EvidenceMatrixItem {
  requirement: string;
  status: 'Strong Match' | 'Partial' | 'Gap';
  resume_evidence: string;
  notes: string;
}

export interface RecommendedCandidateMatch {
  region: RegionCode;
  label: string;
  score: number;
  verdict: Exclude<FitVerdict, 'Pending'>;
  oneLineReason: string;
}

export interface FitEvaluation {
  id: string;
  ownerId: string;
  jobId: string;
  regionUsed: RegionCode;
  overallScore: number;
  verdict: Exclude<FitVerdict, 'Pending'>;
  oneLineSummary: string;
  seniorityAlignment: string;
  evidenceMatrix: EvidenceMatrixItem[];
  strengths: string[];
  weaknessesAndRisks: string[];
  locationAndVisaCheck: string;
  modelUsed?: string;
  judgeNote?: string;
  recommendedCandidates?: RecommendedCandidateMatch[];
  updatedAtIso?: string;
}

export interface RewrittenBullet {
  company_or_role: string;
  original_bullet: string;
  tailored_bullet: string;
  rationale: string;
}

export interface ResumeVariant {
  id: string;
  ownerId: string;
  jobId: string;
  regionUsed: RegionCode;
  tailoredSummary: string;
  prioritizedSkills: string[];
  rewrittenBullets: RewrittenBullet[];
  coverLetter: string;
  needInputCount: number;
  updatedAtIso?: string;
}

export interface WeakTopicItem {
  topic: string;
  gap_reason: string;
  key_concepts: string[];
  practice_questions: string[];
}

export interface StrongTopicItem {
  topic: string;
  resume_win: string;
  defense_strategy: string;
  deep_dive_questions: string[];
}

export interface ArchitecturePrompt {
  title: string;
  scenario: string;
  constraints: string[];
  evaluation_rubric: string[];
}

export interface PrepKit {
  id: string;
  ownerId: string;
  jobId: string;
  regionUsed: RegionCode;
  weakTopics: WeakTopicItem[];
  strongTopics: StrongTopicItem[];
  architecturePrompt: ArchitecturePrompt;
  updatedAtIso?: string;
}

export type NavSection =
  | 'dashboard'
  | 'pipeline'
  | 'resumes'
  | 'ingestion'
  | 'settings';

export interface ConnectedGmailAccount {
  email: string;
  accessToken: string;
  isPrimary: boolean;
}

export type ScanScheduleHours = 0 | 6 | 12 | 24;

export type UserRole = 'admin' | 'user';
