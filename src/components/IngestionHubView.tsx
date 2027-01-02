import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Download,
  ExternalLink,
  Inbox,
  Loader2,
  Mail,
  PlusCircle,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Webhook,
} from 'lucide-react';
import { apiFetch } from '../lib/apiClient.ts';
import {
  ALL_PORTAL_SENDERS_QUERY,
  buildDedupKey,
  detectTargetRegion,
  findDuplicateJob,
  normalizeJobUrl,
  normalizePortal,
  sanitizeExternalUrl,
} from '../lib/regionAndDedup.ts';
import {
  DEFAULT_PREFILTER_KEYWORDS,
  formatBatchStatusMessage,
  matchesPreFilter,
  parsePreFilterKeywords,
  type BatchSummaryInfo,
} from '../lib/evaluationLogic.ts';
import { getProfileDisplayLabel, getSeedResumeRegions } from '../lib/resumeGuards.ts';
import { currentEvaluation } from '../lib/evaluationPresentation.ts';
import { buildVerdictDetails } from '../lib/verdictDetails.ts';
import type {
  AtsCoverage,
  BaseResume,
  ConfidenceLevel,
  ConnectedGmailAccount,
  EligibilityGates,
  EvidenceMatrixItem,
  FitEvaluation,
  FitVerdict,
  IngestSource,
  JobPortal,
  JobRecord,
  RecommendedCandidateMatch,
  RegionCode,
  UserRole,
} from '../types.ts';
import { DecisionTag, RegionTag, ScoreTag } from './StatusVisuals.tsx';

const PORTALS: JobPortal[] = [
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

const SAMPLE_ALERT_EMAIL = `Subject: Your Job Alerts Digest

1. Senior Backend Engineer - Acme Cloud Systems
Location: Berlin, Germany (Hybrid)
Link: https://www.linkedin.com/jobs/view/3984120091/?utm_source=email
Highlights: TypeScript, Node.js, PostgreSQL, distributed APIs, CI/CD.

2. Staff Product Manager - Northstar Analytics
Location: Bengaluru, India
Link: https://www.naukri.com/job-listings-staff-product-manager-northstar-992104
Highlights: B2B SaaS roadmap, enterprise analytics, cross-functional launch leadership.`;

interface ParsedCandidate {
  title: string;
  company: string;
  location: string;
  portal: JobPortal;
  url: string;
  normalizedUrl: string;
  dedupKey: string;
  detectedRegion: RegionCode;
  rawJd: string;
  queueId?: string;
  sourceInbox?: string;
}

interface ScannedEmailSummary {
  id: string;
  from: string;
  subject: string;
  date: string;
  inboxEmail?: string;
  detectedLinksCount?: number;
  extractedCount?: number;
  parseError?: string;
}

export interface BatchEvalSummaryRow {
  jobId: string;
  title: string;
  company: string;
  location: string;
  url: string;
  region: RegionCode;
  score: number;
  verdict: FitVerdict;
  oneLineSummary: string;
  jdEnriched: boolean;
  jdNote?: string;
  modelUsed?: string;
  judgeNote?: string;
  strengths?: string[];
  weaknessesAndRisks?: string[];
  evidenceMatrix?: EvidenceMatrixItem[];
  recommendedCandidates?: RecommendedCandidateMatch[];
  confidenceLevel?: ConfidenceLevel;
  eligibilityGates?: EligibilityGates;
  atsCoverage?: AtsCoverage;
  scoringMethod?: string;
}

const PREFILTER_ENABLED_KEY = 'ccc_prefilter_enabled_v1';
const PREFILTER_KEYWORDS_KEY = 'ccc_prefilter_keywords_v2';

function readStoredPrefilterEnabled(): boolean {
  try {
    const raw = localStorage.getItem(PREFILTER_ENABLED_KEY);
    if (raw === 'false') return false;
  } catch {
    // ignore storage errors
  }
  return true;
}

function readStoredPrefilterKeywords(): string {
  try {
    const raw = localStorage.getItem(PREFILTER_KEYWORDS_KEY);
    if (raw !== null) return raw;
  } catch {
    // ignore storage errors
  }
  return DEFAULT_PREFILTER_KEYWORDS.join(', ');
}

const DAY_OPTIONS = [1, 3, 5, 7, 14, 30] as const;

function buildGmailQuery(source: 'linkedin' | 'all', days: number): string {
  const sender =
    source === 'linkedin'
      ? 'from:jobalerts-noreply@linkedin.com'
      : ALL_PORTAL_SENDERS_QUERY;
  return `${sender} newer_than:${days}d`;
}

function downloadBlob(fileName: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface IngestionHubViewProps {
  existingJobs: JobRecord[];
  evaluations: Record<string, FitEvaluation>;
  resumes: BaseResume[];
  isSignedIn: boolean;
  userRole: UserRole;
  onIngestJobs: (
    candidates: Array<
      ParsedCandidate & {
        activeRegion: RegionCode;
        regionOverride: boolean;
        ingestedVia: IngestSource;
      }
    >
  ) => Promise<{ added: number; skippedDuplicates: number; addedJobs: JobRecord[] }>;
  onEnrichAndEvaluateBatch: (
    candidates: Array<
      ParsedCandidate & {
        activeRegion: RegionCode;
        regionOverride: boolean;
        ingestedVia: IngestSource;
      }
    >,
    onProgress: (message: string) => void,
    options?: {
      fastMode?: boolean;
      skipEvaluated?: boolean;
      useJudge?: boolean;
      onRowComplete?: (row: BatchEvalSummaryRow) => void;
    }
  ) => Promise<BatchEvalSummaryRow[]>;
  onStopBatch: () => void;
  onOpenJobWorkspace: (jobId: string) => void;
  gmailAccounts: ConnectedGmailAccount[];
  onConnectGmail: () => Promise<void>;
  onAddSecondaryGmail: () => Promise<void>;
  onRemoveSecondaryGmail: (email: string) => void;
  onClearPrimaryGmailToken: () => void;
  onRecordScanCompleted: () => void;
  lastScanAtIso: string | null;
}

export function IngestionHubView({
  existingJobs,
  evaluations,
  resumes,
  isSignedIn,
  userRole,
  onIngestJobs,
  onEnrichAndEvaluateBatch,
  onStopBatch,
  onOpenJobWorkspace,
  gmailAccounts,
  onConnectGmail,
  onAddSecondaryGmail,
  onRemoveSecondaryGmail,
  onClearPrimaryGmailToken,
  onRecordScanCompleted,
  lastScanAtIso,
}: IngestionHubViewProps) {
  const hasGmailConnected = gmailAccounts.length > 0;
  const seedRegions = getSeedResumeRegions(resumes);
  const [activePath, setActivePath] = useState<'manual' | 'gmail' | 'webhook'>(
    hasGmailConnected ? 'gmail' : 'manual'
  );

  // Manual Quick Add state
  const [title, setTitle] = useState('');
  const [company, setCompany] = useState('');
  const [location, setLocation] = useState('');
  const [portal, setPortal] = useState<JobPortal>('LinkedIn');
  const [url, setUrl] = useState('');
  const [rawJd, setRawJd] = useState('');
  const [manualRegionOverride, setManualRegionOverride] = useState<'AUTO' | RegionCode>('AUTO');

  // Gmail Alert state
  const [gmailMode, setGmailMode] = useState<'paste' | 'oauth'>('oauth');
  const [emailBody, setEmailBody] = useState('');
  const [gmailSource, setGmailSource] = useState<'linkedin' | 'all'>('all');
  const [gmailDays, setGmailDays] = useState<number>(7);
  const [gmailQueryFilter, setGmailQueryFilter] = useState(() => buildGmailQuery('all', 7));
  const [maxEmailsPerInbox, setMaxEmailsPerInbox] = useState<number>(10);
  const [fastBatchMode, setFastBatchMode] = useState<boolean>(false);
  const [skipAlreadyEvaluated, setSkipAlreadyEvaluated] = useState<boolean>(true);
  const [useJudge, setUseJudge] = useState<boolean>(false);
  const [prefilterEnabled, setPrefilterEnabled] = useState<boolean>(() => readStoredPrefilterEnabled());
  const [prefilterText, setPrefilterText] = useState<string>(() => readStoredPrefilterKeywords());
  const [showPrefilterPanel, setShowPrefilterPanel] = useState<boolean>(false);
  const [suggestingKeywords, setSuggestingKeywords] = useState<boolean>(false);
  const [keywordSuggestNote, setKeywordSuggestNote] = useState<string | null>(null);
  const [restoredKeys, setRestoredKeys] = useState<Set<string>>(() => new Set());
  const [lastBatchSummary, setLastBatchSummary] = useState<BatchSummaryInfo | null>(null);
  const [scannedMessages, setScannedMessages] = useState<ScannedEmailSummary[]>([]);
  const [parsedEmailCandidates, setParsedEmailCandidates] = useState<ParsedCandidate[]>([]);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);
  const [parsingEmail, setParsingEmail] = useState(false);
  const [runningBatch, setRunningBatch] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [addingSecondGmail, setAddingSecondGmail] = useState(false);

  // Webhook Queue state
  const [webhookQueue, setWebhookQueue] = useState<ParsedCandidate[]>([]);
  const [loadingQueue, setLoadingQueue] = useState(false);
  const [apifyJsonInput, setApifyJsonInput] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const autoDetectedRegion = detectTargetRegion(location, portal, url, rawJd, resumes);
  const effectiveRegion =
    manualRegionOverride === 'AUTO' ? autoDetectedRegion : manualRegionOverride;

  const fetchWebhookPending = async () => {
    if (!isSignedIn || userRole !== 'admin') {
      setWebhookQueue([]);
      return;
    }
    setLoadingQueue(true);
    try {
      const res = await apiFetch('/api/ingest/webhook/pending');
      if (!res.ok) return;
      const data = (await res.json()) as {
        jobs?: Array<ParsedCandidate & { id: string }>;
      };
      setWebhookQueue(
        (data.jobs || []).map((j) => ({
          ...j,
          queueId: j.id,
        }))
      );
    } catch {
      // ignore transient error
    } finally {
      setLoadingQueue(false);
    }
  };

  useEffect(() => {
    if (activePath === 'webhook' && isSignedIn && userRole === 'admin') {
      void fetchWebhookPending();
    } else if (activePath === 'webhook' && userRole !== 'admin') {
      setActivePath('gmail');
    }
  }, [activePath, isSignedIn, userRole]);

  const handleManualSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (!title.trim() || !company.trim() || !location.trim() || !rawJd.trim()) {
      setFeedback({ type: 'error', text: 'Title, company, location, and JD text are required.' });
      return;
    }

    setSubmitting(true);
    try {
      const normalizedUrl = normalizeJobUrl(url);
      const dedupKey = buildDedupKey(company, title, location);
      const result = await onIngestJobs([
        {
          title: title.trim(),
          company: company.trim(),
          location: location.trim(),
          portal,
          url: url.trim(),
          normalizedUrl,
          dedupKey,
          detectedRegion: autoDetectedRegion,
          activeRegion: effectiveRegion,
          regionOverride: manualRegionOverride !== 'AUTO',
          rawJd: rawJd.trim(),
          ingestedVia: 'manual',
        },
      ]);

      if (result.skippedDuplicates > 0) {
        setFeedback({
          type: 'error',
          text: 'Duplicate detected: a job with the same URL or company + title + location is already in your pipeline.',
        });
      } else {
        setFeedback({
          type: 'success',
          text: `Ingested "${title}" and routed to ${effectiveRegion} profile.`,
        });
        setTitle('');
        setCompany('');
        setLocation('');
        setUrl('');
        setRawJd('');
        setManualRegionOverride('AUTO');
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to ingest job.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleConnectGmailClick = async () => {
    setFeedback(null);
    setConnectingGoogle(true);
    try {
      await onConnectGmail();
    } catch (err) {
      const base = err instanceof Error ? err.message : 'Google Sign-In failed.';
      const hint = /closed before completing|access_denied|403|testing mode/i.test(base)
        ? `${base} If Google showed "Error 403: access_denied", the app owner needs to add your email under Test users (or publish the OAuth consent screen) in Google Cloud Console. Meanwhile, you can use "Paste Alert Email Body" right now.`
        : base;
      setFeedback({
        type: 'error',
        text: hint,
      });
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleAddSecondaryGmailClick = async () => {
    setFeedback(null);
    setAddingSecondGmail(true);
    try {
      await onAddSecondaryGmail();
      setFeedback({
        type: 'success',
        text: 'Secondary Gmail account connected for this session. Both inboxes will be merged on the next scan.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Could not connect second Gmail account.',
      });
    } finally {
      setAddingSecondGmail(false);
    }
  };

  const handleParseGmail = async () => {
    setFeedback(null);
    setParsingEmail(true);
    setScannedMessages([]);
    try {
      if (gmailMode === 'paste') {
        const res = await apiFetch('/api/ingest/parse-email', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: 'paste',
            emailBody,
          }),
        });
        const data = (await res.json()) as {
          jobs?: ParsedCandidate[];
          error?: string;
          message?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to parse job alert.');
        }
        setParsedEmailCandidates(data.jobs || []);
        setFeedback({
          type: 'success',
          text:
            data.jobs && data.jobs.length > 0
              ? `Extracted ${data.jobs.length} job record(s). Review or click "Enrich Full JDs & Evaluate All" below.`
              : data.message || 'No job records extracted from the pasted alert.',
        });
        return;
      }

      if (gmailAccounts.length === 0) {
        throw new Error('Please sign in with Google first to connect Gmail.');
      }

      const mergedMessages: ScannedEmailSummary[] = [];
      const mergedCandidates: ParsedCandidate[] = [];
      const seenKeys = new Set<string>();
      const errors: string[] = [];
      const serverMessages: string[] = [];

      for (const acct of gmailAccounts) {
        const res = await apiFetch('/api/ingest/parse-email', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Gmail-Access-Token': acct.accessToken,
          },
          body: JSON.stringify({
            mode: 'oauth',
            queryFilter: gmailQueryFilter,
            maxResults: maxEmailsPerInbox,
          }),
        });
        const data = (await res.json()) as {
          jobs?: ParsedCandidate[];
          scannedMessages?: ScannedEmailSummary[];
          error?: string;
          message?: string;
          oauthRequired?: boolean;
        };
        if (res.status === 401 && (data.oauthRequired || /gmail/i.test(data.error || ''))) {
          if (acct.isPrimary) {
            onClearPrimaryGmailToken();
          } else {
            onRemoveSecondaryGmail(acct.email);
          }
          errors.push(`${acct.email}: session expired, please reconnect.`);
          continue;
        }
        if (!res.ok) {
          errors.push(`${acct.email}: ${data.error || 'scan failed'}`);
          continue;
        }
        if (data.message) {
          serverMessages.push(data.message);
        }

        for (const msg of data.scannedMessages || []) {
          mergedMessages.push({ ...msg, inboxEmail: acct.email });
        }
        for (const job of data.jobs || []) {
          const key = job.normalizedUrl || job.dedupKey;
          if (!seenKeys.has(key)) {
            seenKeys.add(key);
            mergedCandidates.push({ ...job, sourceInbox: acct.email });
          }
        }
      }

      onRecordScanCompleted();
      setScannedMessages(mergedMessages);
      setParsedEmailCandidates(mergedCandidates);
      setRestoredKeys(new Set());
      setLastBatchSummary(null);

      if (errors.length > 0 && mergedMessages.length === 0) {
        throw new Error(errors.join(' | '));
      }

      setFeedback({
        type: mergedCandidates.length > 0 ? 'success' : 'error',
        text:
          mergedCandidates.length > 0
            ? `Scanned ${mergedMessages.length} email(s) across ${gmailAccounts.length} inbox(es) and extracted ${mergedCandidates.length} unique job alert(s). Click "Enrich Full JDs & Evaluate All (${mergedCandidates.length})" to read each listing and score fit.`
            : `${serverMessages.join(' ') || `Scanned ${mergedMessages.length} email(s) — no job listings extracted.`}${errors.length ? ` (${errors.join('; ')})` : ''}`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Alert parsing failed.',
      });
    } finally {
      setParsingEmail(false);
    }
  };

  const activePrefilterKeywords = prefilterEnabled ? parsePreFilterKeywords(prefilterText) : [];
  const eligibleEmailCandidates: ParsedCandidate[] = [];
  const filteredEmailCandidates: Array<{ candidate: ParsedCandidate; reason: string; key: string }> = [];
  for (const cand of parsedEmailCandidates) {
    const key = cand.normalizedUrl || cand.dedupKey;
    const matched = restoredKeys.has(key) ? null : matchesPreFilter(cand.title, activePrefilterKeywords);
    if (matched) {
      filteredEmailCandidates.push({ candidate: cand, reason: matched, key });
    } else {
      eligibleEmailCandidates.push(cand);
    }
  }

  const handleTogglePrefilter = (next: boolean) => {
    setPrefilterEnabled(next);
    try {
      localStorage.setItem(PREFILTER_ENABLED_KEY, String(next));
    } catch {
      // ignore storage errors
    }
  };

  const handleChangePrefilterText = (next: string) => {
    setPrefilterText(next);
    try {
      localStorage.setItem(PREFILTER_KEYWORDS_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const handleSuggestPrefilterKeywords = async () => {
    const uploaded = resumes.filter((r) => r.markdownContent.trim().length > 40);
    if (uploaded.length === 0) {
      setKeywordSuggestNote('Upload at least one resume under Resume Profiles first.');
      return;
    }
    setSuggestingKeywords(true);
    setKeywordSuggestNote(null);
    try {
      const res = await apiFetch('/api/resumes/suggest-keywords', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resumes: uploaded.map((r) => ({
            region: r.region,
            label: getProfileDisplayLabel(r),
            markdownContent: r.markdownContent,
          })),
        }),
      });
      const data = (await res.json()) as {
        excludeKeywords?: string[];
        gmailKeywordHint?: string;
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not generate keyword suggestions.');
      }
      const nextKeywords = (data.excludeKeywords || []).filter(Boolean);
      if (nextKeywords.length > 0) {
        const merged = Array.from(
          new Set([...parsePreFilterKeywords(prefilterText), ...nextKeywords])
        );
        handleChangePrefilterText(merged.join(', '));
        setKeywordSuggestNote(
          `Added ${nextKeywords.length} suggested skip keyword(s) from your resume.${
            data.gmailKeywordHint ? ` Tip for Gmail query: ${data.gmailKeywordHint}` : ''
          }`
        );
      } else {
        setKeywordSuggestNote('No additional skip keywords suggested.');
      }
    } catch (err) {
      setKeywordSuggestNote(
        err instanceof Error ? err.message : 'Failed to suggest keywords.'
      );
    } finally {
      setSuggestingKeywords(false);
    }
  };

  const handleRunBatchEnrichAndEvaluate = async () => {
    const targetList = eligibleEmailCandidates;
    if (targetList.length === 0) return;

    const filteredCount = filteredEmailCandidates.length;
    setRunningBatch(true);
    setBatchProgress(`Preparing ${targetList.length} job(s)...`);
    setFeedback(null);
    try {
      const payload = targetList.map((c) => ({
        ...c,
        activeRegion: c.detectedRegion,
        regionOverride: false,
        ingestedVia: (gmailMode === 'oauth' ? 'gmail_oauth' : 'gmail_paste') as IngestSource,
      }));
      const results = await onEnrichAndEvaluateBatch(
        payload,
        (msg) => setBatchProgress(msg),
        {
          fastMode: fastBatchMode,
          skipEvaluated: skipAlreadyEvaluated,
          useJudge,
        }
      );
      setLastBatchSummary({
        evaluated: results.length,
        skippedFiltered: filteredCount,
        skippedEvaluated: Math.max(0, targetList.length - results.length),
      });
      setParsedEmailCandidates([]);
      setRestoredKeys(new Set());
      const strongCount = results.filter((r) => r.verdict === 'Strong Fit' && r.score >= 8).length;
      setFeedback({
        type: 'success',
        text:
          results.length > 0
            ? `Saved & evaluated ${results.length} role(s) (${strongCount} Strong Fit ≥ 8.0)${filteredCount > 0 ? `, filtered out ${filteredCount}` : ''}. All results persist automatically.`
            : 'All eligible scanned roles were already evaluated and saved. Uncheck "Skip already evaluated" or click "Re-evaluate All Saved" to re-score.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Batch evaluation failed.',
      });
    } finally {
      setRunningBatch(false);
      setBatchProgress(null);
    }
  };

  const pendingPipelineJobs = existingJobs.filter((j) => j.fitScore < 0);

  const runBatchOnExistingJobs = async (targetJobs: JobRecord[], label: string) => {
    if (targetJobs.length === 0) return;
    setRunningBatch(true);
    setBatchProgress(`Preparing ${targetJobs.length} ${label}...`);
    setFeedback(null);
    try {
      const payload = targetJobs.map((j) => ({
        title: j.title,
        company: j.company,
        location: j.location,
        portal: j.portal,
        url: j.url,
        normalizedUrl: j.normalizedUrl,
        dedupKey: j.dedupKey,
        detectedRegion: j.detectedRegion,
        activeRegion: j.activeRegion,
        regionOverride: j.regionOverride,
        rawJd: j.rawJd,
        ingestedVia: j.ingestedVia,
      }));
      const results = await onEnrichAndEvaluateBatch(
        payload,
        (msg) => setBatchProgress(msg),
        {
          fastMode: fastBatchMode,
          skipEvaluated: false,
          useJudge,
        }
      );
      setLastBatchSummary({
        evaluated: results.length,
        skippedFiltered: 0,
        skippedEvaluated: 0,
      });
      const strongCount = results.filter((r) => r.verdict === 'Strong Fit' && r.score >= 8).length;
      setFeedback({
        type: 'success',
        text: `Saved & evaluated ${results.length} ${label} (${strongCount} Strong Fit ≥ 8.0). Results stay ranked below.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Batch evaluation failed.',
      });
    } finally {
      setRunningBatch(false);
      setBatchProgress(null);
    }
  };

  const handleEvaluatePendingPipelineJobs = () =>
    runBatchOnExistingJobs(pendingPipelineJobs, 'pending pipeline role(s)');

  const handleReevaluateAllSaved = () => {
    const scoredJobs = existingJobs.filter(
      (j) => j.fitScore >= 0 || j.verdict === 'Insufficient Evidence' || Boolean(evaluations[j.id])
    );
    return runBatchOnExistingJobs(scoredJobs, 'saved role(s)');
  };

  // Persistent ranked rows reconstructed directly from jobs + evaluations so refresh never clears them
  const persistedRankedRows: BatchEvalSummaryRow[] = (() => {
    const map = new Map<string, BatchEvalSummaryRow>();
    for (const job of existingJobs) {
      if (job.fitScore >= 0 || job.verdict === 'Insufficient Evidence' || evaluations[job.id]) {
        const ev = currentEvaluation(job, resumes, evaluations[job.id]);
        map.set(job.id, {
          jobId: job.id,
          title: job.title,
          company: job.company,
          location: job.location,
          url: job.url,
          region: job.activeRegion,
          score: job.fitScore,
          verdict: job.verdict,
          oneLineSummary: ev?.oneLineSummary || 'Saved evaluation is outdated. Open Workspace and re-evaluate.',
          jdEnriched: ev?.confidenceLevel
            ? ev.confidenceLevel === 'full_jd'
            : job.rawJd.length >= 900,
          modelUsed: ev?.modelUsed,
          judgeNote: ev?.judgeNote,
          strengths: ev?.strengths,
          weaknessesAndRisks: ev?.weaknessesAndRisks,
          evidenceMatrix: ev?.evidenceMatrix,
          recommendedCandidates: ev?.recommendedCandidates,
          confidenceLevel: ev?.confidenceLevel,
          eligibilityGates: ev?.eligibilityGates,
          atsCoverage: ev?.atsCoverage,
          scoringMethod: ev?.scoringMethod,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.score - a.score);
  })();

  const handleExportCsv = () => {
    const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = [
      'Rank',
      'Score',
      'Verdict',
      'Recommendation',
      'Region',
      'Title',
      'Company',
      'Location',
      'JD Source',
      'Base Resume JD Terminology Coverage (ATS Proxy)',
      'Model Used',
      'URL',
      'Summary',
      'Strengths',
      'Gaps',
      'Quick Win',
      'Worth It',
      'Calibration / Judge Note',
    ];
    const lines = [header.join(',')];
    persistedRankedRows.forEach((row, idx) => {
      const details = buildVerdictDetails({
        score: row.score,
        verdict: row.verdict,
        oneLineSummary: row.oneLineSummary,
        strengths: row.strengths,
        weaknessesAndRisks: row.weaknessesAndRisks,
        evidenceMatrix: row.evidenceMatrix,
        atsCoverage: row.atsCoverage,
        confidenceLevel: row.confidenceLevel,
      });
      const jdSourceLabel =
        row.confidenceLevel === 'full_jd'
          ? 'Full JD'
          : row.confidenceLevel === 'partial_jd'
            ? 'Partial JD'
            : row.confidenceLevel === 'snippet_only'
              ? 'Snippet Only'
              : row.jdEnriched
                ? 'Full JD'
                : 'Email Snippet';
      lines.push(
        [
          idx + 1,
          row.score >= 0 ? row.score.toFixed(1) : 'N/A',
          row.verdict,
          details.decision || '',
          row.region,
          row.title,
          row.company,
          row.location,
          jdSourceLabel,
          row.atsCoverage?.totalCount ? `${row.atsCoverage.percentage}%` : 'N/A',
          row.modelUsed || 'unknown',
          row.url,
          row.oneLineSummary,
          details.strengths.join(' | '),
          details.gaps.join(' | '),
          details.quickImprovement,
          details.worthIt,
          row.judgeNote || '',
        ]
          .map(esc)
          .join(',')
      );
    });
    downloadBlob(
      `career_evaluations_${new Date().toISOString().slice(0, 10)}.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const handleExportJson = () => {
    downloadBlob(
      `career_evaluations_${new Date().toISOString().slice(0, 10)}.json`,
      JSON.stringify(persistedRankedRows, null, 2),
      'application/json;charset=utf-8'
    );
  };

  const handleImportParsedCandidates = async (
    candidates: ParsedCandidate[],
    source: IngestSource
  ) => {
    setSubmitting(true);
    setFeedback(null);
    try {
      const payload = candidates.map((c) => ({
        ...c,
        activeRegion: c.detectedRegion,
        regionOverride: false,
        ingestedVia: source,
      }));
      const res = await onIngestJobs(payload);

      const ackIds = candidates.map((c) => c.queueId).filter((id): id is string => Boolean(id));
      if (ackIds.length > 0) {
        await apiFetch('/api/ingest/webhook/ack', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: ackIds }),
        });
        await fetchWebhookPending();
      }

      if (source === 'gmail_paste' || source === 'gmail_oauth') {
        setParsedEmailCandidates([]);
      }

      setFeedback({
        type: 'success',
        text: `Imported ${res.added} new job(s). Skipped ${res.skippedDuplicates} duplicate(s).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Import failed.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleImportApifyJson = async () => {
    setFeedback(null);
    try {
      const parsed = JSON.parse(apifyJsonInput) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const candidates: ParsedCandidate[] = items
        .filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
        .map((rec) => {
          const t = String(rec.title || rec.positionName || '').trim();
          const c = String(rec.company || rec.companyName || '').trim();
          const l = String(rec.location || 'Unspecified').trim();
          const p = normalizePortal(String(rec.portal || rec.source || 'Other'));
          const u = String(rec.url || rec.jobUrl || '').trim();
          const jd = String(rec.rawJd || rec.description || `${t} at ${c}`).trim();
          return {
            title: t,
            company: c,
            location: l,
            portal: p,
            url: u,
            normalizedUrl: normalizeJobUrl(u),
            dedupKey: buildDedupKey(c, t, l),
            detectedRegion: detectTargetRegion(l, p, u, jd, resumes),
            rawJd: jd,
          };
        })
        .filter((c) => c.title && c.company);

      if (candidates.length === 0) {
        setFeedback({ type: 'error', text: 'No valid job objects with title and company found in JSON.' });
        return;
      }
      await handleImportParsedCandidates(candidates, 'webhook');
      setApifyJsonInput('');
    } catch {
      setFeedback({ type: 'error', text: 'Invalid JSON payload.' });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          Import Jobs
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Bring in job listings from Gmail alerts across major job boards, manual pastes, or webhooks — duplicates are removed automatically.
        </p>
      </div>

      {seedRegions.length > 0 && (
        <div className="flex items-start gap-3 px-4 py-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-800 dark:text-amber-200 text-xs">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <div>
            <span className="font-semibold">
              Warning — sample mock resume still active ({seedRegions.join(' & ')}):
            </span>{' '}
            Evaluations for {seedRegions.join(' & ')} jobs will run against demo placeholder text instead of your real resume. Upload your real resume in{' '}
            <span className="font-semibold">Resume Profiles</span> and click{' '}
            <span className="font-semibold">Save Profile</span> before evaluating.
          </div>
        </div>
      )}

      {/* Path Switcher */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-200/80 dark:bg-slate-900 border border-slate-300 dark:border-slate-800">
        {[
          { id: 'manual' as const, label: 'Manual Paste / Quick Add', icon: PlusCircle },
          { id: 'gmail' as const, label: 'Gmail Alert Import', icon: Mail },
          ...(userRole === 'admin'
            ? [{ id: 'webhook' as const, label: 'Webhook & Apify Sync', icon: Webhook }]
            : []),
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActivePath(tab.id);
                setFeedback(null);
              }}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                activePath === tab.id
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`px-4 py-3 rounded-lg text-xs border ${
            feedback.type === 'success'
              ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300'
              : 'bg-rose-500/10 border-rose-500/25 text-rose-700 dark:text-rose-300'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* PATH 1: Manual Paste */}
      {activePath === 'manual' && (
        <form
          onSubmit={handleManualSubmit}
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Role Title *
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Principal Edge AI Architect"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Company *
              </label>
              <input
                type="text"
                required
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="e.g. Acme Corp"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Location *
              </label>
              <input
                type="text"
                required
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. London, UK or Austin, TX or Remote"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Source Portal
              </label>
              <select
                value={portal}
                onChange={(e) => setPortal(e.target.value as JobPortal)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                {PORTALS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Original Job URL
              </label>
              <input
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.linkedin.com/jobs/view/..."
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>

            <div className="flex items-center justify-between gap-3 px-3.5 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-500 dark:text-slate-400">Matched Profile:</span>
                <RegionTag
                  region={effectiveRegion}
                  label={getProfileDisplayLabel(
                    resumes.find((r) => r.region === effectiveRegion),
                    effectiveRegion
                  )}
                  overridden={manualRegionOverride !== 'AUTO'}
                />
              </div>
              <select
                value={manualRegionOverride}
                onChange={(e) =>
                  setManualRegionOverride(e.target.value as 'AUTO' | RegionCode)
                }
                aria-label="Override resume profile"
                className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200"
              >
                <option value="AUTO">
                  Auto ({getProfileDisplayLabel(resumes.find((r) => r.region === autoDetectedRegion), autoDetectedRegion)})
                </option>
                {resumes.map((r) => (
                  <option key={r.region} value={r.region}>
                    Use {getProfileDisplayLabel(r)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Raw Job Description (JD) *
            </label>
            <textarea
              required
              rows={10}
              value={rawJd}
              onChange={(e) => setRawJd(e.target.value)}
              placeholder="Paste the full job description text here..."
              className="w-full p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-sm font-medium transition-colors"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <PlusCircle className="w-4 h-4" />
              )}
              {submitting ? 'Adding to Pipeline...' : 'Normalize & Add to Pipeline'}
            </button>
          </div>
        </form>
      )}

      {/* PATH 2: Gmail Alert Import */}
      {activePath === 'gmail' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Job Alert Email Parser
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Supports LinkedIn, Indeed, Naukri, Foundit, StepStone, XING, Glassdoor, and Instahyre alert digests.
              </p>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => setGmailMode('paste')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  gmailMode === 'paste'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Paste Alert Email Body
              </button>
              <button
                type="button"
                onClick={() => setGmailMode('oauth')}
                className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
                  gmailMode === 'oauth'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Gmail OAuth Endpoint
              </button>
            </div>
          </div>

          {gmailMode === 'paste' ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Raw Alert Email Text
                </label>
                <button
                  type="button"
                  onClick={() => setEmailBody(SAMPLE_ALERT_EMAIL)}
                  className="text-xs text-sky-600 dark:text-sky-400 hover:underline"
                >
                  Load Multi-Portal Sample Alert
                </button>
              </div>
              <textarea
                rows={8}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Paste the contents of a LinkedIn, StepStone, Naukri, or Foundit job alert email..."
                className="w-full p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs sm:text-sm font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
            </div>
          ) : gmailAccounts.length === 0 ? (
            <div className="p-5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {isSignedIn
                    ? 'Connect Gmail to Scan Job Alert Digests (Optional)'
                    : 'Connect Gmail to Scan Job Alert Digests'}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 max-w-xl leading-relaxed">
                  Authorize optional read-only Gmail access to scan alerts from LinkedIn, Indeed, Naukri, Foundit, StepStone, XING, Glassdoor, Instahyre, ZipRecruiter, Dice, Wellfound, and Monster. Access stays in memory only for this session. If Google blocks Gmail access while the OAuth consent screen is in Testing mode, use <strong className="font-medium text-slate-800 dark:text-slate-200">Paste Alert Email Body</strong> anytime without connecting Gmail.
                </p>
              </div>
              <button
                type="button"
                disabled={connectingGoogle}
                onClick={handleConnectGmailClick}
                className="inline-flex items-center gap-2.5 px-4 py-2 rounded-lg bg-white text-slate-800 border border-slate-300 hover:bg-slate-50 shadow-sm text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <svg
                  xmlns="http://www.w3.org/2000/svg"
                  viewBox="0 0 48 48"
                  className="w-4 h-4 shrink-0"
                  aria-hidden="true"
                >
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>
                  {connectingGoogle
                    ? 'Connecting...'
                    : isSignedIn
                    ? 'Connect Gmail'
                    : 'Sign in with Google'}
                </span>
              </button>
            </div>
          ) : (
            <div className="space-y-4 p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
              {/* Connected Inboxes */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-slate-500 dark:text-slate-400">
                    Connected Inboxes:
                  </span>
                  {gmailAccounts.map((acct) => (
                    <span
                      key={acct.email}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 font-mono text-xs"
                    >
                      {acct.email}
                      {!acct.isPrimary && (
                        <button
                          type="button"
                          onClick={() => onRemoveSecondaryGmail(acct.email)}
                          className="text-emerald-700 dark:text-emerald-300 hover:text-rose-500"
                          title="Remove secondary inbox"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={addingSecondGmail}
                    onClick={handleAddSecondaryGmailClick}
                    className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                  >
                    {addingSecondGmail ? 'Connecting...' : '+ Add Second Gmail'}
                  </button>
                  {lastScanAtIso && (
                    <span className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums whitespace-nowrap">
                      Last scan: {new Date(lastScanAtIso).toLocaleString()}
                    </span>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Alerts in different accounts? Connect extra Gmail inboxes above with read-only Google sign-in, auto-forward alerts from another inbox to your main Gmail, or paste the alert email directly. We never ask for or store third-party job portal passwords.
              </p>

              {/* Source + Date Range Selector */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {(
                      [
                        { id: 'linkedin', label: 'LinkedIn Alerts' },
                        { id: 'all', label: 'All Portals' },
                      ] as const
                    ).map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        onClick={() => {
                          setGmailSource(src.id);
                          setGmailQueryFilter(buildGmailQuery(src.id, gmailDays));
                        }}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          gmailSource === src.id
                            ? 'bg-sky-600 text-white'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                        }`}
                      >
                        {src.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-xs text-slate-500 dark:text-slate-400 mr-1">
                      Last:
                    </span>
                    {DAY_OPTIONS.map((d) => (
                      <button
                        key={d}
                        type="button"
                        onClick={() => {
                          setGmailDays(d);
                          setGmailQueryFilter(buildGmailQuery(gmailSource, d));
                        }}
                        className={`px-2 py-1 rounded-md text-xs font-mono font-medium border transition-colors whitespace-nowrap shrink-0 ${
                          gmailDays === d
                            ? 'bg-sky-600 text-white border-sky-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {d}d
                      </button>
                    ))}
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 shrink-0">
                  Max Emails:
                  <select
                    value={maxEmailsPerInbox}
                    onChange={(e) => setMaxEmailsPerInbox(Number(e.target.value))}
                    className="px-2 py-1 rounded bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200"
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={15}>15</option>
                    <option value={25}>25</option>
                  </select>
                </label>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Gmail Search Query (defaults to all major job portals across regional domains; edit freely to add custom senders or keywords)
                </label>
                <input
                  type="text"
                  value={gmailQueryFilter}
                  onChange={(e) => setGmailQueryFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            </div>
          )}

          {/* Speed, Judge, Pre-Filter & Deduplication Controls */}
          <div className="space-y-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-4">
                <label
                  className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer"
                  title="Leave unchecked to fetch full job descriptions before scoring. Checking speeds up scans but marks short snippets as Insufficient Evidence."
                >
                  <input
                    type="checkbox"
                    checked={fastBatchMode}
                    onChange={(e) => setFastBatchMode(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Fast snippet mode (skip full-JD web fetch)</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={skipAlreadyEvaluated}
                    onChange={(e) => setSkipAlreadyEvaluated(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Skip already evaluated jobs</span>
                </label>
                <label
                  className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer"
                  title="Calls a second distinct Gemini model to audit each score. Uses extra API quota."
                >
                  <input
                    type="checkbox"
                    checked={useJudge}
                    onChange={(e) => setUseJudge(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                  />
                  <span>LLM-as-Judge audit (extra quota)</span>
                </label>
                <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefilterEnabled}
                    onChange={(e) => handleTogglePrefilter(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-600 focus:ring-sky-500"
                  />
                  <span>Title pre-filter ({activePrefilterKeywords.length})</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowPrefilterPanel((v) => !v)}
                  className="text-sky-600 dark:text-sky-400 hover:underline font-medium"
                >
                  {showPrefilterPanel ? 'Hide keywords' : 'Edit skip list'}
                </button>
              </div>
              <span
                className={`font-medium whitespace-nowrap ${
                  isSignedIn
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-amber-600 dark:text-amber-400'
                }`}
              >
                {isSignedIn
                  ? 'Auto-saving each job to Firestore'
                  : 'Local backup active — Sign in to sync Firestore'}
              </span>
            </div>

            {showPrefilterPanel && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Comma-separated skip keywords matched against <strong>job titles only</strong> (to drop irrelevant alerts before spending AI evaluation calls).
                  </span>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      disabled={suggestingKeywords}
                      onClick={() => void handleSuggestPrefilterKeywords()}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-600 dark:text-sky-400 hover:underline disabled:opacity-50 whitespace-nowrap"
                    >
                      {suggestingKeywords ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3" />
                      )}
                      Suggest Keywords (AI)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChangePrefilterText('')}
                      className="text-[11px] text-slate-600 dark:text-slate-300 hover:underline whitespace-nowrap"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {keywordSuggestNote && (
                  <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                    {keywordSuggestNote}
                  </p>
                )}
                <textarea
                  rows={2}
                  value={prefilterText}
                  onChange={(e) => handleChangePrefilterText(e.target.value)}
                  placeholder="e.g. intern, junior, sales, recruiter"
                  className="w-full px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-500 dark:text-slate-400">
              {batchProgress ? (
                <span className="font-mono text-sky-600 dark:text-sky-400">
                  {batchProgress}
                </span>
              ) : (
                <span>
                  {formatBatchStatusMessage({
                    pendingCount: eligibleEmailCandidates.length,
                    scannedEmailsCount: scannedMessages.length,
                    lastBatchSummary,
                  })}
                  {eligibleEmailCandidates.length > 0 && filteredEmailCandidates.length > 0
                    ? ` (${filteredEmailCandidates.length} filtered out by skip list.)`
                    : ''}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={parsingEmail || runningBatch || (gmailMode === 'oauth' && gmailAccounts.length === 0)}
                onClick={handleParseGmail}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium transition-colors whitespace-nowrap"
              >
                {parsingEmail ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Mail className="w-3.5 h-3.5" />
                )}
                {parsingEmail
                  ? 'Scanning & Parsing...'
                  : gmailMode === 'oauth'
                    ? `Scan ${gmailAccounts.length || 1} Gmail Inbox${gmailAccounts.length > 1 ? 'es' : ''}`
                    : 'Parse Alert with Gemini'}
              </button>

              {runningBatch ? (
                <button
                  type="button"
                  onClick={onStopBatch}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Stop &amp; Keep Saved
                </button>
              ) : (
                <button
                  type="button"
                  disabled={
                    submitting ||
                    parsingEmail ||
                    eligibleEmailCandidates.length === 0
                  }
                  onClick={handleRunBatchEnrichAndEvaluate}
                  title={
                    eligibleEmailCandidates.length === 0
                      ? 'Scan Gmail first to extract eligible job candidates'
                      : 'Fetch job descriptions and score fit against your matched resume profile'
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  {eligibleEmailCandidates.length > 0
                    ? `Enrich Full JDs & Evaluate All (${eligibleEmailCandidates.length})`
                    : 'Enrich Full JDs & Evaluate All'}
                </button>
              )}

              {!runningBatch && parsedEmailCandidates.length === 0 && pendingPipelineJobs.length > 0 && (
                <button
                  type="button"
                  disabled={submitting || parsingEmail}
                  onClick={handleEvaluatePendingPipelineJobs}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 text-emerald-700 dark:text-emerald-300 text-xs font-medium transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  Evaluate Pending Pipeline ({pendingPipelineJobs.length})
                </button>
              )}
            </div>
          </div>

          {parsedEmailCandidates.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Normalized Candidates ({eligibleEmailCandidates.length} eligible
                  {filteredEmailCandidates.length > 0
                    ? ` · ${filteredEmailCandidates.length} filtered`
                    : ''})
                </h3>
                <button
                  type="button"
                  disabled={submitting || runningBatch || eligibleEmailCandidates.length === 0}
                  onClick={() =>
                    handleImportParsedCandidates(
                      eligibleEmailCandidates,
                      gmailMode === 'oauth' ? 'gmail_oauth' : 'gmail_paste'
                    )
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors"
                >
                  Import Eligible Only (Skip Evaluation)
                </button>
              </div>

              {eligibleEmailCandidates.length > 0 && (
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                  {eligibleEmailCandidates.map((cand, idx) => {
                    const isDup = Boolean(findDuplicateJob(existingJobs, cand));
                    const safeUrl = sanitizeExternalUrl(cand.url);
                    return (
                      <div
                        key={idx}
                        className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-0.5 min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            {cand.title}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400">
                            {cand.company} · {cand.location} · {cand.portal}
                            {cand.sourceInbox ? ` · ${cand.sourceInbox}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <RegionTag
                            region={cand.detectedRegion}
                            label={getProfileDisplayLabel(
                              resumes.find((r) => r.region === cand.detectedRegion),
                              cand.detectedRegion
                            )}
                          />
                          {isDup && (
                            <span className="px-2 py-0.5 rounded bg-amber-500/10 text-amber-600 dark:text-amber-300 border border-amber-500/25">
                              In Pipeline
                            </span>
                          )}
                          {safeUrl && (
                            <a
                              href={safeUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                            >
                              Link
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {filteredEmailCandidates.length > 0 && (
                <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-amber-700 dark:text-amber-300">
                      Filtered by Title Pre-Filter ({filteredEmailCandidates.length}) — not sent to Gemini
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRestoredKeys((prev) => {
                          const next = new Set(prev);
                          for (const item of filteredEmailCandidates) next.add(item.key);
                          return next;
                        });
                      }}
                      className="text-amber-700 dark:text-amber-300 hover:underline font-medium"
                    >
                      Restore All
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    {filteredEmailCandidates.map(({ candidate, reason, key }) => (
                      <div key={key} className="flex items-center justify-between gap-2 text-[11px]">
                        <div className="truncate text-slate-700 dark:text-slate-300">
                          <span className="font-medium">{candidate.title}</span> — {candidate.company}{' '}
                          <span className="font-mono text-amber-700 dark:text-amber-400">
                            (matched &ldquo;{reason}&rdquo;)
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setRestoredKeys((prev) => {
                              const next = new Set(prev);
                              next.add(key);
                              return next;
                            });
                          }}
                          className="px-2 py-0.5 rounded border border-amber-500/40 text-amber-700 dark:text-amber-300 hover:bg-amber-500/10 whitespace-nowrap shrink-0"
                        >
                          Restore
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {scannedMessages.length > 0 && (
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Scanned Gmail Messages ({scannedMessages.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {scannedMessages.map((msg) => (
                  <div
                    key={`${msg.inboxEmail || ''}_${msg.id}`}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {msg.subject}
                      </div>
                      {typeof msg.extractedCount === 'number' && (
                        <span
                          className={`px-1.5 py-0.5 rounded font-mono text-[11px] whitespace-nowrap shrink-0 border ${
                            msg.extractedCount > 0
                              ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25'
                              : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
                          }`}
                        >
                          {msg.extractedCount} job{msg.extractedCount === 1 ? '' : 's'}
                          {typeof msg.detectedLinksCount === 'number' && msg.detectedLinksCount > 0
                            ? ` / ${msg.detectedLinksCount} links`
                            : ''}
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 truncate">
                      {msg.from}
                      {msg.inboxEmail ? ` · Inbox: ${msg.inboxEmail}` : ''}
                    </div>
                    {msg.parseError && (
                      <div className="text-rose-600 dark:text-rose-400 text-[11px] truncate">
                        Parse error: {msg.parseError}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Persistent Ranked Fit Evaluation Results (survives refresh!) */}
          {persistedRankedRows.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Saved &amp; Ranked Fit Evaluations ({persistedRankedRows.length})
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {isSignedIn
                      ? 'Persisted in Firebase Firestore and reloaded automatically whenever you sign in.'
                      : 'Saved in local browser backup for this device. Sign in with Google to sync permanently to Firestore.'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={runningBatch || parsingEmail}
                    onClick={handleReevaluateAllSaved}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-50 text-xs font-medium text-sky-700 dark:text-sky-300 whitespace-nowrap"
                    title="Re-scores all saved roles using the calibrated 1–10 rubric"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${runningBatch ? 'animate-spin' : ''}`} />
                    Re-evaluate All ({persistedRankedRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={handleExportCsv}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleExportJson}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Export JSON
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2.5 px-3 font-medium">Role &amp; Company</th>
                      <th className="py-2.5 px-3 font-medium">Region</th>
                      <th className="py-2.5 px-3 font-medium">Fit Score</th>
                      <th className="py-2.5 px-3 font-medium">Application guidance</th>
                      <th className="py-2.5 px-3 font-medium">Recommendation</th>
                      <th className="py-2.5 px-3 font-medium text-right sticky right-0 bg-slate-50 dark:bg-slate-950">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                    {persistedRankedRows.map((row) => {
                      const safeUrl = sanitizeExternalUrl(row.url);
                      const details = buildVerdictDetails({
                        score: row.score,
                        verdict: row.verdict,
                        oneLineSummary: row.oneLineSummary,
                        strengths: row.strengths,
                        weaknessesAndRisks: row.weaknessesAndRisks,
                        evidenceMatrix: row.evidenceMatrix,
                        atsCoverage: row.atsCoverage,
                        confidenceLevel: row.confidenceLevel,
                      });
                      return (
                        <tr key={row.jobId} className="align-top group">
                          <td className="py-3 px-3 max-w-[240px]">
                            {safeUrl ? (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-start gap-1 font-semibold text-sky-700 dark:text-sky-300 hover:underline leading-snug"
                                title="Open job listing in new tab"
                              >
                                <span>{row.title}</span>
                                <ExternalLink className="w-3 h-3 shrink-0 mt-0.5 opacity-80" />
                              </a>
                            ) : (
                              <div className="font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                                {row.title}
                              </div>
                            )}
                            <div className="text-slate-500 dark:text-slate-400 mt-0.5">
                              {row.company} · {row.location}
                            </div>
                          </td>
                          <td className="py-3 px-3 space-y-1">
                            <RegionTag
                              region={row.region}
                              label={getProfileDisplayLabel(
                                resumes.find((r) => r.region === row.region),
                                row.region
                              )}
                            />
                            {row.recommendedCandidates && row.recommendedCandidates.length >= 2 && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 space-y-0.5 max-w-[160px]">
                                <div className="font-medium text-emerald-700 dark:text-emerald-400 truncate">
                                  Best: {row.recommendedCandidates[0].label} ({row.recommendedCandidates[0].score.toFixed(1)})
                                </div>
                                {row.recommendedCandidates[1] && (
                                  <div className="truncate">
                                    Alt: {row.recommendedCandidates[1].label} ({row.recommendedCandidates[1].score.toFixed(1)})
                                  </div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 space-y-1">
                            <ScoreTag score={row.score} verdict={row.verdict} />
                            <div
                              className={`text-[11px] font-medium ${
                                row.confidenceLevel === 'full_jd' || (!row.confidenceLevel && row.jdEnriched)
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                              title={row.jdNote}
                            >
                              {row.confidenceLevel === 'full_jd'
                                ? 'Full JD'
                                : row.confidenceLevel === 'partial_jd'
                                  ? 'Partial JD'
                                  : row.confidenceLevel === 'snippet_only'
                                    ? 'Snippet Only'
                                    : row.jdEnriched
                                      ? 'Full JD'
                                      : 'Email Snippet'}
                            </div>
                            {row.atsCoverage && row.atsCoverage.totalCount > 0 && (
                              <div title="Exact wording of JD requirements in the evaluated base résumé, not a vendor ATS score. Fit measures evidence separately." className="text-[10px] font-mono tabular-nums text-slate-600 dark:text-slate-400">
                                JD wording (ATS proxy) {row.atsCoverage.percentage}% ({row.atsCoverage.matchedCount}/{row.atsCoverage.totalCount})
                              </div>
                            )}
                            {!!row.atsCoverage?.supportedMissingKeywords?.length && (
                              <div className="text-[11px] text-amber-700 dark:text-amber-400">
                                {row.atsCoverage.supportedMissingKeywords.length} supported term(s) to review for tailoring
                              </div>
                            )}
                            {!row.atsCoverage?.totalCount && <div className="text-[10px] text-slate-500">JD wording N/A{row.verdict === 'Pending' ? ' · Re-evaluate' : ''}</div>}
                            {row.modelUsed && (
                              <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 max-w-[170px] truncate" title={row.modelUsed}>
                                {row.modelUsed}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-300 min-w-[240px] max-w-sm space-y-2">
                            <div className="font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
                              {row.oneLineSummary}
                            </div>
                            {details.strengths.length > 0 && (
                              <div className="space-y-0.5">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">
                                  Strengths
                                </div>
                                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  {details.strengths.map((item, i) => (
                                    <li key={i}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            {details.gaps.length > 0 && (
                              <div className="space-y-0.5">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-700 dark:text-amber-400">
                                  Gaps
                                </div>
                                <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                                  {details.gaps.map((item, i) => (
                                    <li key={i}>{item}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                            <div className="pt-1 border-t border-slate-200/70 dark:border-slate-800 space-y-1 text-[11px] leading-relaxed">
                              <div>
                                <span className="font-semibold text-slate-700 dark:text-slate-200">
                                  Quick Win:{' '}
                                </span>
                                <span>{details.quickImprovement}</span>
                              </div>
                              <div>
                                <span className="font-semibold text-slate-700 dark:text-slate-200">
                                  Worth It?:{' '}
                                </span>
                                <span>{details.worthIt}</span>
                              </div>
                            </div>
                            {row.judgeNote && (
                              <div className="text-[11px] text-sky-600 dark:text-sky-400">
                                {row.judgeNote}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            <DecisionTag decision={details.decision} href={safeUrl} />
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap sticky right-0 bg-white dark:bg-slate-900">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => onOpenJobWorkspace(row.jobId)}
                                className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium"
                              >
                                Workspace
                              </button>
                              {safeUrl && (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-2 py-1 rounded border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 inline-flex items-center gap-1"
                                >
                                  Listing
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* PATH 3: Webhook & Apify Sync */}
      {activePath === 'webhook' && userRole === 'admin' && (
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Incoming Webhook Buffer (Disk-Persisted)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Jobs pushed to <span className="font-mono">POST /api/ingest/webhook</span> using <span className="font-mono">INGEST_WEBHOOK_SECRET</span> survive server restarts until synced.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={fetchWebhookPending}
                  disabled={loadingQueue}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingQueue ? 'animate-spin' : ''}`} />
                  Refresh Queue
                </button>
                {webhookQueue.length > 0 && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => handleImportParsedCandidates(webhookQueue, 'webhook')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium"
                  >
                    Sync All ({webhookQueue.length})
                  </button>
                )}
              </div>
            </div>

            {webhookQueue.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500 dark:text-slate-400 flex flex-col items-center gap-2">
                <Inbox className="w-5 h-5 text-slate-400" />
                <span>No pending webhook payloads in the buffer.</span>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {webhookQueue.map((item, idx) => (
                  <div key={idx} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {item.title}
                      </div>
                      <div className="text-slate-500 dark:text-slate-400">
                        {item.company} · {item.location} · {item.portal}
                      </div>
                    </div>
                    <RegionTag
                      region={item.detectedRegion}
                      label={getProfileDisplayLabel(
                        resumes.find((r) => r.region === item.detectedRegion),
                        item.detectedRegion
                      )}
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Batch Import Structured Apify / Scraper JSON
            </h3>
            <textarea
              rows={6}
              value={apifyJsonInput}
              onChange={(e) => setApifyJsonInput(e.target.value)}
              placeholder='[{"title": "Senior Software Engineer", "company": "Acme Corp", "location": "Berlin, Germany", "portal": "LinkedIn", "url": "https://...", "rawJd": "..."}]'
              className="w-full p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
            <div className="flex justify-end">
              <button
                type="button"
                disabled={submitting || !apifyJsonInput.trim()}
                onClick={handleImportApifyJson}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-medium"
              >
                Import JSON Batch
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
