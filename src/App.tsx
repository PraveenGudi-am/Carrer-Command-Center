import { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Briefcase,
  FileText,
  Inbox,
  LayoutDashboard,
  LogIn,
  Menu,
  Settings,
  X,
} from 'lucide-react';
import { BaseResumesView } from './components/BaseResumesView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { IngestionHubView, type BatchEvalSummaryRow } from './components/IngestionHubView.tsx';
import { LandingSignInPage } from './components/LandingSignInPage.tsx';
import { LegalPage } from './components/LegalPage.tsx';
import { PipelineView } from './components/PipelineView.tsx';
import { SettingsView } from './components/SettingsView.tsx';
import { apiFetch } from './lib/apiClient.ts';
import { currentEvaluation, displayJobScore } from './lib/evaluationPresentation.ts';
import { SCORING_METHOD, evaluationJdHash } from './lib/deterministicScoring.ts';
import {
  auth,
  clearGmailAccessToken,
  connectGmailAccount,
  connectSecondaryGmailAccount,
  formatAuthErrorMessage,
  getGmailAccessToken,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase.ts';
import {
  createJobInFirestore,
  deleteJobInFirestore,
  ensureSeedAndLoadWorkspace,
  saveEvaluationInFirestore,
  savePrepKitInFirestore,
  saveResumeInFirestore,
  saveVariantInFirestore,
  saveWorkspacePreferenceInFirestore,
  updateJobJdInFirestore,
  updateJobRegionInFirestore,
  updateJobStatusInFirestore,
} from './lib/firestoreStore.ts';
import { findDuplicateJob, normalizeJobUrl } from './lib/regionAndDedup.ts';
import {
  findSiblingResumesInRegion,
  pickResumesToAutoSync,
  resolveCanonicalResumeId,
  upsertResumeByRegion,
} from './lib/resumeGuards.ts';
import type {
  BaseResume,
  ConnectedGmailAccount,
  FitEvaluation,
  IngestSource,
  JobPortal,
  JobRecord,
  JobStatus,
  NavSection,
  PrepKit,
  RegionCode,
  ResumeVariant,
  ScanScheduleHours,
  UserRole,
} from './types.ts';

const SCAN_SCHEDULE_KEY = 'ccc_scan_schedule_hours';
const LAST_SCAN_KEY = 'ccc_last_gmail_scan_iso';
const LOCAL_JOBS_BACKUP_KEY = 'ccc_jobs_backup_v1';
const LOCAL_EVALS_BACKUP_KEY = 'ccc_evals_backup_v1';
const LOCAL_RESUMES_BACKUP_KEY = 'ccc_resumes_backup_v1';
const PREFILTER_KEYWORDS_KEY = 'ccc_prefilter_keywords_v2';

function readStoredSchedule(): ScanScheduleHours {
  try {
    const raw = Number(localStorage.getItem(SCAN_SCHEDULE_KEY));
    if (raw === 0 || raw === 6 || raw === 12 || raw === 24) return raw;
  } catch {
    // ignore storage errors
  }
  return 24;
}

function readStoredLastScan(): string | null {
  try {
    const raw = localStorage.getItem(LAST_SCAN_KEY);
    return raw && raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

function readLocalJobsBackup(): JobRecord[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_JOBS_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as JobRecord[]) : null;
  } catch {
    return null;
  }
}

function readLocalEvalsBackup(): Record<string, FitEvaluation> | null {
  try {
    const raw = localStorage.getItem(LOCAL_EVALS_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, FitEvaluation>) : null;
  } catch {
    return null;
  }
}

function readLocalResumesBackup(): BaseResume[] | null {
  try {
    const raw = localStorage.getItem(LOCAL_RESUMES_BACKUP_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    return parsed.filter(
      (r): r is BaseResume =>
        typeof r === 'object' &&
        r !== null &&
        'region' in r &&
        'markdownContent' in r &&
        'sourceType' in r
    );
  } catch {
    return null;
  }
}

function writeLocalResumesBackup(resumes: BaseResume[]): void {
  try {
    const realOnly = resumes.filter(
      (r) => r.sourceType !== 'seed' && r.markdownContent.trim().length > 0
    );
    if (realOnly.length > 0) {
      localStorage.setItem(LOCAL_RESUMES_BACKUP_KEY, JSON.stringify(realOnly));
    }
  } catch {
    // ignore storage quota errors
  }
}

function writeLocalBackup(jobs: JobRecord[], evaluations: Record<string, FitEvaluation>): void {
  try {
    localStorage.setItem(LOCAL_JOBS_BACKUP_KEY, JSON.stringify(jobs.slice(0, 300)));
    localStorage.setItem(LOCAL_EVALS_BACKUP_KEY, JSON.stringify(evaluations));
  } catch {
    // ignore quota errors
  }
}

function readLegalRoute(): 'privacy' | 'terms' | null {
  if (typeof window === 'undefined') return null;
  const p = window.location.pathname.replace(/\/+$/, '');
  if (p === '/privacy') return 'privacy';
  if (p === '/terms') return 'terms';
  return null;
}

function WorkspaceApp() {
  const [legalRoute, setLegalRoute] = useState<'privacy' | 'terms' | null>(() => readLegalRoute());
  const [navSection, setNavSection] = useState<NavSection>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const onPopState = () => setLegalRoute(readLegalRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userRole, setUserRole] = useState<UserRole>('user');
  const [gmailToken, setGmailToken] = useState<string | null>(() => getGmailAccessToken());
  const [secondaryGmailAccounts, setSecondaryGmailAccounts] = useState<ConnectedGmailAccount[]>([]);
  const [scanScheduleHours, setScanScheduleHours] = useState<ScanScheduleHours>(() =>
    readStoredSchedule()
  );
  const [lastScanAtIso, setLastScanAtIso] = useState<string | null>(() => readStoredLastScan());
  const [enrichingJobId, setEnrichingJobId] = useState<string | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [resumes, setResumes] = useState<BaseResume[]>([]);
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [evaluations, setEvaluations] = useState<Record<string, FitEvaluation>>({});
  const [variants, setVariants] = useState<Record<string, ResumeVariant>>({});
  const [prepKits, setPrepKits] = useState<Record<string, PrepKit>>({});
  const [defaultRegionOverride, setDefaultRegionOverride] = useState<'AUTO' | RegionCode>('AUTO');

  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<{
    jobId: string;
    type: 'eval' | 'tailor' | 'prep';
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const stopBatchRef = useRef(false);

  const handleStopBatch = () => {
    stopBatchRef.current = true;
  };

  const gmailAccounts: ConnectedGmailAccount[] = [
    ...(gmailToken
      ? [
          {
            email: user?.email || 'Primary Gmail',
            accessToken: gmailToken,
            isPrimary: true,
          },
        ]
      : []),
    ...secondaryGmailAccounts,
  ];

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [theme]);

  useEffect(() => {
    void testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        clearGmailAccessToken();
        setGmailToken(null);
        setUserRole('user');
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  const userId = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !userId) return;
    let cancelled = false;
    apiFetch('/api/me')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { role?: unknown } | null) => {
        if (cancelled) return;
        setUserRole(data?.role === 'admin' ? 'admin' : 'user');
      })
      .catch(() => {
        if (!cancelled) setUserRole('user');
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, userId]);

  useEffect(() => {
    if (!authReady || !userId) return;
    let cancelled = false;
    setLoadingWorkspace(true);
    ensureSeedAndLoadWorkspace(userId)
      .then(async (data) => {
        if (cancelled) return;
        const localBackup = readLocalResumesBackup() || [];
        const { merged, toUpload } = pickResumesToAutoSync(data.resumes, localBackup, userId);
        setResumes(merged);
        writeLocalResumesBackup(merged);
        setJobs(data.jobs);
        setEvaluations(data.evaluations);
        setVariants(data.variants);
        setPrepKits(data.prepKits);
        setDefaultRegionOverride(data.defaultRegionOverride);
        writeLocalBackup(data.jobs, data.evaluations);

        if (toUpload.length > 0) {
          for (const item of toUpload) {
            try {
              const saved = await saveResumeInFirestore(item);
              if (cancelled) return;
              const syncedItem: BaseResume = {
                ...item,
                id: saved.id,
                updatedAtIso: saved.updatedAtIso,
              };
              setResumes((prev) => {
                const next = upsertResumeByRegion(prev, syncedItem);
                writeLocalResumesBackup(next);
                return next;
              });
            } catch (syncErr) {
              if (!cancelled) {
                setActionError(
                  `Could not auto-sync local ${item.region} resume to Firestore: ${
                    syncErr instanceof Error ? syncErr.message : String(syncErr)
                  }`
                );
              }
            }
          }
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setActionError(err instanceof Error ? err.message : 'Failed to load Firestore workspace.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingWorkspace(false);
      });

    return () => {
      cancelled = true;
    };
  }, [authReady, userId]);

  const handleSignIn = async (loginHint?: string) => {
    setAuthNotice(null);
    try {
      await signInWithGoogle(loginHint);
    } catch (err) {
      setAuthNotice(formatAuthErrorMessage(err));
    }
  };

  const handleConnectGmail = async () => {
    setAuthNotice(null);
    try {
      const account = await connectGmailAccount(user?.email || undefined);
      if (user?.email && account.email.toLowerCase() === user.email.toLowerCase()) {
        setGmailToken(account.accessToken);
        return;
      }
      setSecondaryGmailAccounts((prev) => {
        const filtered = prev.filter(
          (a) => a.email.toLowerCase() !== account.email.toLowerCase()
        );
        return [...filtered, { ...account, isPrimary: false }];
      });
    } catch (err) {
      throw new Error(formatAuthErrorMessage(err));
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    setGmailToken(null);
    setSecondaryGmailAccounts([]);
    try {
      localStorage.removeItem(LOCAL_JOBS_BACKUP_KEY);
      localStorage.removeItem(LOCAL_EVALS_BACKUP_KEY);
      localStorage.removeItem(LOCAL_RESUMES_BACKUP_KEY);
      localStorage.removeItem(PREFILTER_KEYWORDS_KEY);
      localStorage.removeItem(LAST_SCAN_KEY);
    } catch {
      // ignore storage errors
    }
    setResumes([]);
    setJobs([]);
    setEvaluations({});
    setVariants({});
    setPrepKits({});
    setUserRole('user');
    setSelectedJobId(null);
    setNavSection('dashboard');
  };

  const handleAddSecondaryGmail = async () => {
    setAuthNotice(null);
    try {
      const account = await connectSecondaryGmailAccount();
      setSecondaryGmailAccounts((prev) => {
        if (user?.email && account.email.toLowerCase() === user.email.toLowerCase()) {
          return prev;
        }
        const filtered = prev.filter(
          (a) => a.email.toLowerCase() !== account.email.toLowerCase()
        );
        return [...filtered, { ...account, isPrimary: false }];
      });
    } catch (err) {
      throw new Error(formatAuthErrorMessage(err));
    }
  };

  const handleRemoveSecondaryGmail = (email: string) => {
    setSecondaryGmailAccounts((prev) =>
      prev.filter((a) => a.email.toLowerCase() !== email.toLowerCase())
    );
  };

  const handleRecordScanCompleted = () => {
    const nowIso = new Date().toISOString();
    setLastScanAtIso(nowIso);
    try {
      localStorage.setItem(LAST_SCAN_KEY, nowIso);
    } catch {
      // ignore storage errors
    }
  };

  const handleChangeScanSchedule = (hours: ScanScheduleHours) => {
    setScanScheduleHours(hours);
    try {
      localStorage.setItem(SCAN_SCHEDULE_KEY, String(hours));
    } catch {
      // ignore storage errors
    }
  };

  const handleSaveResume = async (updated: BaseResume) => {
    if (!user) return;
    const ownerId = user.uid;
    let canonical: BaseResume = {
      ...updated,
      ownerId,
      id: resolveCanonicalResumeId(ownerId, updated.region),
      updatedAtIso: updated.updatedAtIso || new Date().toISOString(),
    };
    const saved = await saveResumeInFirestore(canonical);
    canonical = {
      ...canonical,
      id: saved.id,
      updatedAtIso: saved.updatedAtIso,
    };
    setResumes((prev) => {
      const next = upsertResumeByRegion(prev, canonical);
      writeLocalResumesBackup(next);
      return next;
    });
  };

  const handleApplySuggestedSkipKeywords = (keywords: string[]) => {
    try {
      const existingRaw = localStorage.getItem(PREFILTER_KEYWORDS_KEY) || '';
      const existing = existingRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const merged = Array.from(new Set([...existing, ...keywords.map((s) => s.trim()).filter(Boolean)]));
      localStorage.setItem(PREFILTER_KEYWORDS_KEY, merged.join(', '));
    } catch {
      // ignore storage errors
    }
  };

  const handleIngestJobs = async (
    candidates: Array<{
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
      ingestedVia: IngestSource;
    }>
  ): Promise<{ added: number; skippedDuplicates: number; addedJobs: JobRecord[] }> => {
    if (!user) return { added: 0, skippedDuplicates: 0, addedJobs: [] };
    let added = 0;
    let skippedDuplicates = 0;
    const addedJobs: JobRecord[] = [];
    const ownerId = user.uid;
    const currentList = [...jobs];

    for (const cand of candidates) {
      const dup = findDuplicateJob(currentList, cand);
      if (dup) {
        skippedDuplicates += 1;
        continue;
      }

      const finalRegion =
        !cand.regionOverride && defaultRegionOverride !== 'AUTO'
          ? defaultRegionOverride
          : cand.activeRegion;

      const newJob: JobRecord = {
        id: `${ownerId}_job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        ownerId,
        title: cand.title,
        company: cand.company,
        location: cand.location,
        portal: cand.portal,
        url: cand.url,
        normalizedUrl: cand.normalizedUrl,
        dedupKey: cand.dedupKey,
        detectedRegion: cand.detectedRegion,
        activeRegion: finalRegion,
        regionOverride: cand.regionOverride || defaultRegionOverride !== 'AUTO',
        rawJd: cand.rawJd,
        status: 'New',
        fitScore: -1,
        verdict: 'Pending',
        appliedAt: '',
        ingestedVia: cand.ingestedVia,
        updatedAtIso: new Date().toISOString(),
      };

      currentList.unshift(newJob);
      addedJobs.push(newJob);
      added += 1;
      if (user) {
        await createJobInFirestore(newJob);
      }
    }

    setJobs(currentList);
    return { added, skippedDuplicates, addedJobs };
  };

  const handleEnrichJobJd = async (
    jobId: string
  ): Promise<{ enriched: boolean; note?: string }> => {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return { enriched: false, note: 'Job record not found.' };
    setEnrichingJobId(jobId);
    try {
      const res = await apiFetch('/api/jobs/enrich-jd', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: job.url,
          title: job.title,
          company: job.company,
          fallbackJd: job.rawJd,
        }),
      });
      const data = (await res.json()) as {
        fullJd?: string;
        canonicalUrl?: string;
        enriched?: boolean;
        note?: string;
      };
      if (!res.ok) {
        return { enriched: false, note: data.note || 'JD enrichment request failed.' };
      }

      const nextJd = data.fullJd && data.fullJd.trim() ? data.fullJd.trim() : job.rawJd;
      const nextUrl =
        data.canonicalUrl && data.canonicalUrl.trim() ? data.canonicalUrl.trim() : job.url;
      const nextNormalizedUrl = normalizeJobUrl(nextUrl);

      if (data.enriched || nextUrl !== job.url) {
        const updatedJob: JobRecord = {
          ...job,
          url: nextUrl,
          normalizedUrl: nextNormalizedUrl,
          rawJd: nextJd,
          updatedAtIso: new Date().toISOString(),
        };
        setJobs((prev) => prev.map((j) => (j.id === jobId ? updatedJob : j)));
        if (user) {
          await updateJobJdInFirestore(updatedJob);
        }
      }

      return {
        enriched: Boolean(data.enriched),
        note:
          data.note ||
          (data.enriched
            ? 'Full job description fetched and saved.'
            : 'Portal blocked full listing; kept existing JD snippet.'),
      };
    } catch (err) {
      return {
        enriched: false,
        note: err instanceof Error ? err.message : 'Failed to fetch full job description.',
      };
    } finally {
      setEnrichingJobId(null);
    }
  };

  const handleEnrichAndEvaluateBatch = async (
    candidates: Array<{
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
      ingestedVia: IngestSource;
    }>,
    onProgress: (message: string) => void,
    options?: {
      fastMode?: boolean;
      skipEvaluated?: boolean;
      useJudge?: boolean;
      onRowComplete?: (row: BatchEvalSummaryRow) => void;
    }
  ): Promise<BatchEvalSummaryRow[]> => {
    const ownerId = user?.uid || 'preview';
    const fastMode = options?.fastMode ?? true;
    const skipEvaluated = options?.skipEvaluated ?? true;
    const useJudge = options?.useJudge ?? false;
    stopBatchRef.current = false;

    const workingJobs = [...jobs];
    const workingEvals = { ...evaluations };
    const results: BatchEvalSummaryRow[] = [];
    let completed = 0;
    let skippedAlreadyScored = 0;
    let failedSaves = 0;

    // Pre-filter already-evaluated roles when skipEvaluated is enabled
    const queue = candidates.filter((cand) => {
      if (!skipEvaluated) return true;
      const existing = findDuplicateJob(workingJobs, {
        normalizedUrl: normalizeJobUrl(cand.url),
        dedupKey: cand.dedupKey,
      });
      if (existing && currentEvaluation(existing, resumes, workingEvals[existing.id]) &&
          workingEvals[existing.id].overallScore >= 0 &&
          (cand.rawJd.trim().length < 450 || evaluationJdHash(cand.rawJd) === evaluationJdHash(existing.rawJd))) {
        skippedAlreadyScored += 1;
        return false;
      }
      return true;
    });

    if (queue.length === 0) {
      onProgress(
        `All ${skippedAlreadyScored} role(s) are already evaluated and saved. Uncheck "Skip already evaluated" to re-score.`
      );
      return [];
    }

    const total = queue.length;
    let cursor = 0;
    const concurrency = fastMode ? 3 : 2;

    const persistSnapshot = () => {
      setJobs([...workingJobs]);
      setEvaluations({ ...workingEvals });
      writeLocalBackup(workingJobs, workingEvals);
    };

    const processOne = async (cand: (typeof queue)[number]) => {
      if (stopBatchRef.current) return;

      let fullJd = cand.rawJd;
      let canonicalUrl = cand.url;
      let jdEnriched = false;
      let jdNote: string | undefined;

      if (cand.url) {
        try {
          const enrichRes = await apiFetch('/api/jobs/enrich-jd', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              url: cand.url,
              title: cand.title,
              company: cand.company,
              fallbackJd: cand.rawJd,
              fastMode,
            }),
          });
          if (enrichRes.ok) {
            const enrichData = (await enrichRes.json()) as {
              fullJd?: string;
              canonicalUrl?: string;
              enriched?: boolean;
              note?: string;
            };
            if (enrichData.fullJd && enrichData.fullJd.trim()) {
              fullJd = enrichData.fullJd.trim();
            }
            if (enrichData.canonicalUrl && enrichData.canonicalUrl.trim()) {
              canonicalUrl = enrichData.canonicalUrl.trim();
            }
            jdEnriched = Boolean(enrichData.enriched);
            jdNote = enrichData.note;
          }
        } catch {
          jdNote = 'Could not reach listing; evaluated using alert snippet.';
        }
      }

      if (stopBatchRef.current) return;

      const normalizedUrl = normalizeJobUrl(canonicalUrl);
      const existingIdx = workingJobs.findIndex((j) =>
        Boolean(
          findDuplicateJob([j], {
            normalizedUrl,
            dedupKey: cand.dedupKey,
          })
        )
      );

      let targetJob: JobRecord;
      if (existingIdx >= 0) {
        const existingDup = workingJobs[existingIdx];
        targetJob = jdEnriched
          ? {
              ...existingDup,
              url: canonicalUrl,
              normalizedUrl,
              rawJd: fullJd,
              updatedAtIso: new Date().toISOString(),
            }
          : existingDup;
        workingJobs[existingIdx] = targetJob;
        if (user && jdEnriched) {
          try {
            await updateJobJdInFirestore(targetJob);
          } catch {
            failedSaves += 1;
          }
        }
      } else {
        const finalRegion =
          !cand.regionOverride && defaultRegionOverride !== 'AUTO'
            ? defaultRegionOverride
            : cand.activeRegion;
        targetJob = {
          id: `${ownerId}_job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          ownerId,
          title: cand.title,
          company: cand.company,
          location: cand.location,
          portal: cand.portal,
          url: canonicalUrl,
          normalizedUrl,
          dedupKey: cand.dedupKey,
          detectedRegion: cand.detectedRegion,
          activeRegion: finalRegion,
          regionOverride: cand.regionOverride || defaultRegionOverride !== 'AUTO',
          rawJd: fullJd,
          status: 'New',
          fitScore: -1,
          verdict: 'Pending',
          appliedAt: '',
          ingestedVia: cand.ingestedVia,
          updatedAtIso: new Date().toISOString(),
        };
        workingJobs.unshift(targetJob);
        if (user) {
          try {
            await createJobInFirestore(targetJob);
          } catch {
            failedSaves += 1;
          }
        }
      }

      const baseResume = resumes.find((r) => r.region === targetJob.activeRegion);
      if (!baseResume) {
        completed += 1;
        persistSnapshot();
        return;
      }

      try {
        const existingEval = workingEvals[targetJob.id];
        const candidateResumes = findSiblingResumesInRegion(resumes, targetJob.activeRegion);
        const evalRes = await apiFetch('/api/jobs/evaluate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            job: targetJob,
            baseResume,
            candidateResumes: candidateResumes.length >= 2 ? candidateResumes : undefined,
            fastBatch: fastMode,
            useJudge,
            jdEnriched,
            cachedRequirements: existingEval?.scoringMethod === SCORING_METHOD ? existingEval.extractedRequirements : undefined,
            cachedRequirementsHash: existingEval?.scoringMethod === SCORING_METHOD ? existingEval.requirementsJdHash : undefined,
          }),
        });
        const evalData = (await evalRes.json()) as {
          evaluation?: Omit<FitEvaluation, 'id' | 'ownerId' | 'jobId'>;
          error?: string;
        };
        if (evalRes.ok && evalData.evaluation) {
          const fullEval: FitEvaluation = {
            id: targetJob.id,
            ownerId,
            jobId: targetJob.id,
            ...evalData.evaluation,
          };
          const switchedToBestFit =
            !targetJob.regionOverride && fullEval.regionUsed !== targetJob.activeRegion;
          targetJob = {
            ...targetJob,
            activeRegion: switchedToBestFit ? fullEval.regionUsed : targetJob.activeRegion,
            fitScore: fullEval.overallScore,
            verdict: fullEval.verdict,
            updatedAtIso: new Date().toISOString(),
          };
          const idx = workingJobs.findIndex((j) => j.id === targetJob.id);
          if (idx >= 0) workingJobs[idx] = targetJob;
          workingEvals[targetJob.id] = fullEval;

          if (user) {
            try {
              if (switchedToBestFit) {
                await updateJobRegionInFirestore(targetJob.id, fullEval.regionUsed, false);
              }
              await saveEvaluationInFirestore(fullEval);
            } catch {
              failedSaves += 1;
            }
          }

          const row: BatchEvalSummaryRow = {
            jobId: targetJob.id,
            title: targetJob.title,
            company: targetJob.company,
            location: targetJob.location,
            url: targetJob.url,
            region: targetJob.activeRegion,
            score: fullEval.overallScore,
            verdict: fullEval.verdict,
            oneLineSummary: fullEval.oneLineSummary,
            jdEnriched,
            jdNote,
            modelUsed: fullEval.modelUsed,
            judgeNote: fullEval.judgeNote,
            strengths: fullEval.strengths,
            weaknessesAndRisks: fullEval.weaknessesAndRisks,
            evidenceMatrix: fullEval.evidenceMatrix,
            recommendedCandidates: fullEval.recommendedCandidates,
            confidenceLevel: fullEval.confidenceLevel,
            eligibilityGates: fullEval.eligibilityGates,
            atsCoverage: fullEval.atsCoverage,
            scoringMethod: fullEval.scoringMethod,
          };
          results.push(row);
          options?.onRowComplete?.(row);
        }
      } catch {
        // Keep job saved even if individual evaluation fails
      } finally {
        completed += 1;
        // Persist immediately after EVERY SINGLE role finishes so progress is never lost
        persistSnapshot();
        onProgress(
          `Saved ${completed}/${total}${skippedAlreadyScored > 0 ? ` (skipped ${skippedAlreadyScored} already evaluated)` : ''}${failedSaves > 0 ? ` · ${failedSaves} cloud sync warning(s)` : ''} — latest: ${cand.title}`
        );
      }
    };

    const workers = Array.from({ length: Math.min(concurrency, total) }, async () => {
      while (!stopBatchRef.current) {
        const nextIdx = cursor;
        cursor += 1;
        if (nextIdx >= total) break;
        await processOne(queue[nextIdx]);
      }
    });

    onProgress(
      `Evaluating ${total} role(s) (${concurrency}x parallel${fastMode ? ', fast batch mode' : ''})${skippedAlreadyScored > 0 ? `, skipping ${skippedAlreadyScored} already evaluated` : ''}...`
    );
    await Promise.all(workers);

    results.sort((a, b) => b.score - a.score);
    return results;
  };

  const handleUpdateStatus = async (jobId: string, status: JobStatus) => {
    const existing = jobs.find((j) => j.id === jobId);
    if (!existing) return;
    const nextAppliedAt =
      status === 'Applied'
        ? existing.appliedAt || new Date().toISOString()
        : existing.appliedAt;

    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, status, appliedAt: nextAppliedAt } : j
      )
    );
    if (user) {
      await updateJobStatusInFirestore(jobId, status, nextAppliedAt);
    }
  };

  const handleOverrideRegion = async (jobId: string, region: RegionCode) => {
    const existing = jobs.find((j) => j.id === jobId);
    if (!existing) return;
    const regionOverride = region !== existing.detectedRegion;
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, activeRegion: region, regionOverride } : j
      )
    );
    if (user) {
      await updateJobRegionInFirestore(jobId, region, regionOverride);
    }
  };

  const handleDeleteJob = async (jobId: string) => {
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    if (selectedJobId === jobId) setSelectedJobId(null);
    if (user) {
      await deleteJobInFirestore(jobId);
    }
  };

  const handleEvaluateJob = async (jobId: string) => {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;
    const baseResume = resumes.find((r) => r.region === job.activeRegion);
    if (!baseResume) return;

    setBusyAction({ jobId, type: 'eval' });
    setActionError(null);
    try {
      const existingEval = evaluations[job.id];
      const candidateResumes = findSiblingResumesInRegion(resumes, job.activeRegion);
      const res = await apiFetch('/api/jobs/evaluate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job,
          baseResume,
          candidateResumes: candidateResumes.length >= 2 ? candidateResumes : undefined,
          useJudge: true,
          jdEnriched: job.rawJd.trim().length >= 900,
          cachedRequirements: existingEval?.scoringMethod === SCORING_METHOD ? existingEval.extractedRequirements : undefined,
          cachedRequirementsHash: existingEval?.scoringMethod === SCORING_METHOD ? existingEval.requirementsJdHash : undefined,
        }),
      });
      const data = (await res.json()) as {
        evaluation?: Omit<FitEvaluation, 'id' | 'ownerId' | 'jobId'>;
        error?: string;
      };
      if (!res.ok || !data.evaluation) {
        throw new Error(data.error || 'Fit evaluation failed.');
      }

      const fullEval: FitEvaluation = {
        id: job.id,
        ownerId: user?.uid || 'preview',
        jobId: job.id,
        ...data.evaluation,
      };
      const switchedToBestFit =
        !job.regionOverride && fullEval.regionUsed !== job.activeRegion;

      setEvaluations((prev) => ({ ...prev, [job.id]: fullEval }));
      setJobs((prev) =>
        prev.map((j) =>
          j.id === job.id
            ? {
                ...j,
                activeRegion: switchedToBestFit ? fullEval.regionUsed : j.activeRegion,
                fitScore: fullEval.overallScore,
                verdict: fullEval.verdict,
              }
            : j
        )
      );

      if (user) {
        if (switchedToBestFit) {
          await updateJobRegionInFirestore(job.id, fullEval.regionUsed, false);
        }
        await saveEvaluationInFirestore(fullEval);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Evaluation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleGenerateTailor = async (jobId: string) => {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;
    const baseResume = resumes.find((r) => r.region === job.activeRegion);
    if (!baseResume) return;

    setBusyAction({ jobId, type: 'tailor' });
    setActionError(null);
    try {
      const res = await apiFetch('/api/jobs/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job,
          baseResume,
          evaluation: currentEvaluation(job, resumes, evaluations[job.id]) || null,
        }),
      });
      const data = (await res.json()) as {
        variant?: Omit<ResumeVariant, 'id' | 'ownerId' | 'jobId'>;
        error?: string;
      };
      if (!res.ok || !data.variant) {
        throw new Error(data.error || 'Document tailoring failed.');
      }

      const fullVariant: ResumeVariant = {
        id: job.id,
        ownerId: user?.uid || 'preview',
        jobId: job.id,
        ...data.variant,
      };

      setVariants((prev) => ({ ...prev, [job.id]: fullVariant }));
      if (user) {
        await saveVariantInFirestore(fullVariant);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Tailoring failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveVariant = async (variant: ResumeVariant) => {
    setVariants((prev) => ({ ...prev, [variant.jobId]: variant }));
    if (user) {
      await saveVariantInFirestore({ ...variant, ownerId: user.uid });
    }
  };

  const handleGeneratePrep = async (jobId: string) => {
    const job = jobs.find((j) => j.id === jobId);
    if (!job) return;
    const baseResume = resumes.find((r) => r.region === job.activeRegion);
    if (!baseResume) return;

    setBusyAction({ jobId, type: 'prep' });
    setActionError(null);
    try {
      const res = await apiFetch('/api/jobs/prep', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job,
          baseResume,
          evaluation: currentEvaluation(job, resumes, evaluations[job.id]) || null,
        }),
      });
      const data = (await res.json()) as {
        prepKit?: Omit<PrepKit, 'id' | 'ownerId' | 'jobId'>;
        error?: string;
      };
      if (!res.ok || !data.prepKit) {
        throw new Error(data.error || 'Prep kit generation failed.');
      }

      const fullPrep: PrepKit = {
        id: job.id,
        ownerId: user?.uid || 'preview',
        jobId: job.id,
        ...data.prepKit,
      };

      setPrepKits((prev) => ({ ...prev, [job.id]: fullPrep }));
      if (user) {
        await savePrepKitInFirestore(fullPrep);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Prep generation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const navItems: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
    { id: 'pipeline', label: 'Job Tracker', icon: Briefcase },
    { id: 'resumes', label: 'Resume Profiles', icon: FileText },
    { id: 'ingestion', label: 'Import Jobs', icon: Inbox },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const openJobWorkspace = (jobId: string) => {
    setSelectedJobId(jobId);
    setNavSection('pipeline');
  };

  if (legalRoute) {
    return (
      <LegalPage
        page={legalRoute}
        onBack={() => {
          window.history.pushState({}, '', '/');
          setLegalRoute(null);
        }}
      />
    );
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex items-center justify-center p-6">
        <div className="text-sm text-slate-500 dark:text-slate-400">
          Checking session...
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingSignInPage
        onSignIn={() => void handleSignIn()}
        authNotice={authNotice}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Left Sidebar (Desktop) */}
      <aside className="no-print hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60">
        <div className="h-16 px-5 flex items-center border-b border-slate-200 dark:border-slate-800">
          <span className="font-display text-base font-semibold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
            Career Command Center
          </span>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = navSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setNavSection(item.id);
                  if (item.id !== 'pipeline') setSelectedJobId(null);
                }}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-600/10 text-sky-700 dark:text-sky-300'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {user ? (
            <div className="space-y-1">
              <div className="text-xs font-medium text-slate-800 dark:text-slate-200 truncate">
                {user.displayName || 'Workspace User'}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {user.email}
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void handleSignIn()}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white text-xs font-medium transition-colors"
            >
              <LogIn className="w-3.5 h-3.5" />
              Sign in to Sync Firestore
            </button>
          )}
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-64 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-display text-sm font-semibold">
                Career Command Center
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setNavSection(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium ${
                      navSection === item.id
                        ? 'bg-sky-600/10 text-sky-700 dark:text-sky-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile/Tablet Top Bar */}
        <header className="no-print h-14 lg:h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800 bg-white/80 dark:bg-slate-950/80 backdrop-blur flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {navItems.find((n) => n.id === navSection)?.label}
            </span>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {loadingWorkspace && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Syncing Firestore...
              </span>
            )}
            {!user && (
              <button
                type="button"
                onClick={() => void handleSignIn()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Google Sync
              </button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-7xl w-full mx-auto">
          {authNotice && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300">
              {authNotice}
            </div>
          )}

          {actionError && navSection !== 'pipeline' && (
            <div className="mb-4 px-4 py-3 rounded-lg bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 flex items-start justify-between gap-3">
              <span className="break-all">{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="shrink-0 px-2 py-0.5 rounded border border-rose-500/30 hover:bg-rose-500/15"
              >
                Dismiss
              </button>
            </div>
          )}

          {scanScheduleHours > 0 &&
            navSection !== 'ingestion' &&
            (!lastScanAtIso ||
              Date.now() - new Date(lastScanAtIso).getTime() >
                scanScheduleHours * 3600 * 1000) && (
              <div className="no-print mb-4 px-4 py-2.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
                <span>
                  Scheduled Gmail alert check is due ({scanScheduleHours}h interval
                  {lastScanAtIso
                    ? `, last scan ${new Date(lastScanAtIso).toLocaleDateString()}`
                    : ', not scanned yet'}
                  ).
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setNavSection('ingestion');
                    setSelectedJobId(null);
                  }}
                  className="font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open Import Jobs
                </button>
              </div>
            )}

          {navSection === 'dashboard' && (
            <DashboardView
              jobs={jobs.map((job) => displayJobScore(job, currentEvaluation(job, resumes, evaluations[job.id])))}
              resumes={resumes}
              onNavigate={(sec) => {
                setNavSection(sec);
                setSelectedJobId(null);
              }}
              onSelectJob={openJobWorkspace}
              onEvaluateJob={(id) => {
                openJobWorkspace(id);
                void handleEvaluateJob(id);
              }}
              onMarkApplied={(id) => void handleUpdateStatus(id, 'Applied')}
              evaluatingJobId={
                busyAction?.type === 'eval' ? busyAction.jobId : null
              }
            />
          )}

          {navSection === 'pipeline' && (
            <PipelineView
              jobs={jobs.map((job) => displayJobScore(job, currentEvaluation(job, resumes, evaluations[job.id])))}
              resumes={resumes}
              evaluations={evaluations}
              variants={variants}
              prepKits={prepKits}
              selectedJobId={selectedJobId}
              onSelectJob={setSelectedJobId}
              onUpdateStatus={handleUpdateStatus}
              onOverrideRegion={handleOverrideRegion}
              onDeleteJob={handleDeleteJob}
              onEvaluateJob={handleEvaluateJob}
              onGenerateTailor={handleGenerateTailor}
              onSaveVariant={handleSaveVariant}
              onGeneratePrep={handleGeneratePrep}
              onEnrichJobJd={handleEnrichJobJd}
              enrichingJobId={enrichingJobId}
              busyAction={busyAction}
              actionError={actionError}
            />
          )}

          {navSection === 'resumes' && (
            <BaseResumesView
              resumes={resumes}
              isSignedIn={Boolean(user)}
              onSaveResume={handleSaveResume}
              onApplySuggestedSkipKeywords={handleApplySuggestedSkipKeywords}
            />
          )}

          {navSection === 'ingestion' && (
            <IngestionHubView
              existingJobs={jobs.map((job) => displayJobScore(job, currentEvaluation(job, resumes, evaluations[job.id])))}
              evaluations={evaluations}
              resumes={resumes}
              isSignedIn={Boolean(user)}
              userRole={userRole}
              onIngestJobs={handleIngestJobs}
              onEnrichAndEvaluateBatch={handleEnrichAndEvaluateBatch}
              onStopBatch={handleStopBatch}
              onOpenJobWorkspace={openJobWorkspace}
              gmailAccounts={gmailAccounts}
              onConnectGmail={handleConnectGmail}
              onAddSecondaryGmail={handleAddSecondaryGmail}
              onRemoveSecondaryGmail={handleRemoveSecondaryGmail}
              onClearPrimaryGmailToken={() => {
                clearGmailAccessToken();
                setGmailToken(null);
              }}
              onRecordScanCompleted={handleRecordScanCompleted}
              lastScanAtIso={lastScanAtIso}
            />
          )}

          {navSection === 'settings' && (
            <SettingsView
              user={user}
              userRole={userRole}
              resumes={resumes}
              onSignIn={() => void handleSignIn()}
              onSignOut={handleSignOut}
              theme={theme}
              onToggleTheme={() =>
                setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
              }
              defaultRegionOverride={defaultRegionOverride}
              onChangeDefaultRegion={(val) => {
                setDefaultRegionOverride(val);
                if (user) {
                  void saveWorkspacePreferenceInFirestore(user.uid, val);
                }
              }}
              scanScheduleHours={scanScheduleHours}
              onChangeScanSchedule={handleChangeScanSchedule}
              lastScanAtIso={lastScanAtIso}
            />
          )}
        </main>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
