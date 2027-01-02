import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase.ts';
import { getSeedResumes } from './seedData.ts';
import { ensureBothRegionsPresent, resolveCanonicalResumeId } from './resumeGuards.ts';
import type {
  BaseResume,
  FitEvaluation,
  JobRecord,
  PrepKit,
  RegionCode,
  ResumeVariant,
} from '../types.ts';

export interface WorkspaceData {
  resumes: BaseResume[];
  jobs: JobRecord[];
  evaluations: Record<string, FitEvaluation>;
  variants: Record<string, ResumeVariant>;
  prepKits: Record<string, PrepKit>;
  defaultRegionOverride: 'AUTO' | RegionCode;
}

function toIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return typeof val === 'string' ? val : undefined;
}

const inFlightWorkspaceLoads = new Map<string, Promise<WorkspaceData>>();

export async function ensureSeedAndLoadWorkspace(uid: string): Promise<WorkspaceData> {
  const existingLoad = inFlightWorkspaceLoads.get(uid);
  if (existingLoad) {
    return existingLoad;
  }
  const loadPromise = loadWorkspaceInternal(uid).finally(() => {
    inFlightWorkspaceLoads.delete(uid);
  });
  inFlightWorkspaceLoads.set(uid, loadPromise);
  return loadPromise;
}

async function loadWorkspaceInternal(uid: string): Promise<WorkspaceData> {
  const workspacePath = `workspaces/${uid}`;
  const workspaceRef = doc(db, 'workspaces', uid);

  let defaultRegionOverride: 'AUTO' | RegionCode = 'AUTO';

  try {
    defaultRegionOverride = await runTransaction(db, async (tx) => {
      const snap = await tx.get(workspaceRef);
      if (snap.exists()) {
        const d = snap.data();
        if (typeof d.defaultRegionOverride === 'string' && d.defaultRegionOverride.trim()) {
          return d.defaultRegionOverride.trim() as 'AUTO' | RegionCode;
        }
        return 'AUTO';
      }
      tx.set(workspaceRef, {
        ownerId: uid,
        seeded: true,
        defaultRegionOverride: 'AUTO',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return 'AUTO';
    });
  } catch (err) {
    // Handle edge case where another tab created the workspace simultaneously; only recover if it now exists and is readable.
    let recovered = false;
    try {
      const retrySnap = await getDoc(workspaceRef);
      if (retrySnap.exists()) {
        const d = retrySnap.data();
        if (typeof d.defaultRegionOverride === 'string' && d.defaultRegionOverride.trim()) {
          defaultRegionOverride = d.defaultRegionOverride.trim() as 'AUTO' | RegionCode;
        }
        recovered = true;
      }
    } catch {
      recovered = false;
    }
    if (!recovered) {
      handleFirestoreError(err, OperationType.WRITE, workspacePath);
    }
  }

  const resumes: BaseResume[] = [];
  try {
    const q = query(collection(db, 'resumes'), where('ownerId', '==', uid), limit(25));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data();
      resumes.push({
        id: d.id,
        ownerId: String(data.ownerId),
        region: String(data.region) as RegionCode,
        ...(typeof data.label === 'string' && data.label.trim() ? { label: data.label.trim() } : {}),
        ...(typeof data.regionGroup === 'string' && data.regionGroup.trim() ? { regionGroup: data.regionGroup.trim() } : {}),
        ...(typeof data.roleTrack === 'string' && data.roleTrack.trim() ? { roleTrack: data.roleTrack.trim() } : {}),
        ...(Array.isArray(data.routingKeywords)
          ? {
              routingKeywords: data.routingKeywords
                .filter((k): k is string => typeof k === 'string')
                .map((k) => k.trim())
                .filter(Boolean)
                .slice(0, 30),
            }
          : {}),
        fileName: String(data.fileName),
        headerLine: String(data.headerLine),
        markdownContent: String(data.markdownContent),
        sourceType: data.sourceType as BaseResume['sourceType'],
        updatedAtIso: toIso(data.updatedAt),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'resumes');
  }

  const jobs: JobRecord[] = [];
  try {
    const q = query(collection(db, 'jobs'), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data();
      jobs.push({
        id: d.id,
        ownerId: String(data.ownerId),
        title: String(data.title),
        company: String(data.company),
        location: String(data.location),
        portal: data.portal,
        url: String(data.url),
        normalizedUrl: String(data.normalizedUrl),
        dedupKey: String(data.dedupKey),
        detectedRegion: data.detectedRegion,
        activeRegion: data.activeRegion,
        regionOverride: Boolean(data.regionOverride),
        rawJd: String(data.rawJd),
        status: data.status,
        fitScore: Number(data.fitScore),
        verdict: data.verdict,
        appliedAt: String(data.appliedAt || ''),
        ingestedVia: data.ingestedVia,
        createdAtIso: toIso(data.createdAt),
        updatedAtIso: toIso(data.updatedAt),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'jobs');
  }

  jobs.sort((a, b) => (b.updatedAtIso || '').localeCompare(a.updatedAtIso || ''));

  const evaluations: Record<string, FitEvaluation> = {};
  try {
    const q = query(collection(db, 'evaluations'), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data();
      const ev: FitEvaluation = {
        id: d.id,
        ownerId: String(data.ownerId),
        jobId: String(data.jobId),
        regionUsed: data.regionUsed,
        overallScore: Number(data.overallScore),
        verdict: data.verdict,
        oneLineSummary: String(data.oneLineSummary),
        seniorityAlignment: String(data.seniorityAlignment),
        evidenceMatrix: Array.isArray(data.evidenceMatrix) ? data.evidenceMatrix : [],
        strengths: Array.isArray(data.strengths) ? data.strengths : [],
        weaknessesAndRisks: Array.isArray(data.weaknessesAndRisks) ? data.weaknessesAndRisks : [],
        locationAndVisaCheck: String(data.locationAndVisaCheck),
        ...(typeof data.modelUsed === 'string' && data.modelUsed ? { modelUsed: data.modelUsed } : {}),
        ...(typeof data.judgeNote === 'string' && data.judgeNote ? { judgeNote: data.judgeNote } : {}),
        ...(Array.isArray(data.recommendedCandidates) && data.recommendedCandidates.length > 0
          ? { recommendedCandidates: data.recommendedCandidates.slice(0, 10) }
          : {}),
        ...(data.confidenceLevel === 'full_jd' || data.confidenceLevel === 'partial_jd' || data.confidenceLevel === 'snippet_only'
          ? { confidenceLevel: data.confidenceLevel }
          : {}),
        ...(data.eligibilityGates && typeof data.eligibilityGates === 'object'
          ? { eligibilityGates: data.eligibilityGates }
          : {}),
        ...(data.scoreBreakdown && typeof data.scoreBreakdown === 'object'
          ? { scoreBreakdown: data.scoreBreakdown }
          : {}),
        ...(data.atsCoverage && typeof data.atsCoverage === 'object'
          ? { atsCoverage: data.atsCoverage }
          : {}),
        ...(typeof data.scoringMethod === 'string' && data.scoringMethod
          ? { scoringMethod: data.scoringMethod }
          : {}),
        ...(Array.isArray(data.extractedRequirements) && data.extractedRequirements.length > 0
          ? { extractedRequirements: data.extractedRequirements.slice(0, 20) }
          : {}),
        ...(typeof data.requirementsJdHash === 'string' && data.requirementsJdHash
          ? { requirementsJdHash: data.requirementsJdHash }
          : {}),
        ...(Array.isArray(data.failedCandidates) && data.failedCandidates.length > 0
          ? { failedCandidates: data.failedCandidates.slice(0, 10) }
          : {}),
        updatedAtIso: toIso(data.updatedAt),
      };
      evaluations[ev.jobId] = ev;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'evaluations');
  }

  const variants: Record<string, ResumeVariant> = {};
  try {
    const q = query(collection(db, 'variants'), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data();
      const v: ResumeVariant = {
        id: d.id,
        ownerId: String(data.ownerId),
        jobId: String(data.jobId),
        regionUsed: data.regionUsed,
        tailoredSummary: String(data.tailoredSummary),
        prioritizedSkills: Array.isArray(data.prioritizedSkills) ? data.prioritizedSkills : [],
        rewrittenBullets: Array.isArray(data.rewrittenBullets) ? data.rewrittenBullets : [],
        coverLetter: String(data.coverLetter),
        needInputCount: Number(data.needInputCount || 0),
        updatedAtIso: toIso(data.updatedAt),
      };
      variants[v.jobId] = v;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'variants');
  }

  const prepKits: Record<string, PrepKit> = {};
  try {
    const q = query(collection(db, 'prep_kits'), where('ownerId', '==', uid), limit(500));
    const snap = await getDocs(q);
    for (const d of snap.docs) {
      const data = d.data();
      const pk: PrepKit = {
        id: d.id,
        ownerId: String(data.ownerId),
        jobId: String(data.jobId),
        regionUsed: data.regionUsed,
        weakTopics: Array.isArray(data.weakTopics) ? data.weakTopics : [],
        strongTopics: Array.isArray(data.strongTopics) ? data.strongTopics : [],
        architecturePrompt: data.architecturePrompt,
        updatedAtIso: toIso(data.updatedAt),
      };
      prepKits[pk.jobId] = pk;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'prep_kits');
  }

  const normalizedResumes = ensureBothRegionsPresent(resumes, uid, getSeedResumes(uid));

  return {
    resumes: normalizedResumes,
    jobs,
    evaluations,
    variants,
    prepKits,
    defaultRegionOverride,
  };
}

export async function saveResumeInFirestore(
  resume: BaseResume
): Promise<{ id: string; updatedAtIso?: string }> {
  const canonicalId = resolveCanonicalResumeId(resume.ownerId, resume.region);
  const path = `resumes/${canonicalId}`;
  const ref = doc(db, 'resumes', canonicalId);
  const safeKeywords = Array.isArray(resume.routingKeywords)
    ? resume.routingKeywords.map((k) => k.trim()).filter(Boolean).slice(0, 30)
    : [];
  const payload = {
    ...(resume.label?.trim() ? { label: resume.label.trim().slice(0, 80) } : {}),
    ...(resume.regionGroup?.trim() ? { regionGroup: resume.regionGroup.trim().slice(0, 80) } : {}),
    ...(resume.roleTrack?.trim() ? { roleTrack: resume.roleTrack.trim().slice(0, 80) } : {}),
    routingKeywords: safeKeywords,
    fileName: resume.fileName.slice(0, 200),
    headerLine: resume.headerLine.slice(0, 300),
    markdownContent: resume.markdownContent.slice(0, 60000),
    sourceType: resume.sourceType,
    updatedAt: serverTimestamp(),
  };

  try {
    try {
      await updateDoc(ref, payload);
    } catch (updateErr) {
      const code = (updateErr as { code?: string })?.code;
      if (code === 'not-found' || code === 'permission-denied') {
        await setDoc(ref, {
          ownerId: resume.ownerId,
          region: resume.region,
          ...payload,
          createdAt: serverTimestamp(),
        });
      } else {
        throw updateErr;
      }
    }

    const verified = await getDoc(ref);
    if (!verified.exists()) {
      throw new Error(`Firestore read-back failed for ${path}.`);
    }
    const data = verified.data();
    return {
      id: canonicalId,
      updatedAtIso: toIso(data.updatedAt) || new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createJobInFirestore(job: JobRecord): Promise<void> {
  const path = `jobs/${job.id}`;
  const safeTitle = (job.title || 'Untitled Role').trim().slice(0, 200) || 'Untitled Role';
  const safeCompany = (job.company || 'Unspecified Company').trim().slice(0, 160) || 'Unspecified Company';
  const safeLocation = (job.location || 'Unspecified').trim().slice(0, 160) || 'Unspecified';
  const safeDedup = (job.dedupKey || `${safeCompany}|${safeTitle}|${safeLocation}`).trim().slice(0, 500);
  const safeRawJd = (job.rawJd || `${safeTitle} at ${safeCompany}`).trim().slice(0, 40000);
  const safeScore = Math.max(-1, Math.min(10, Number.isFinite(job.fitScore) ? job.fitScore : -1));
  try {
    await setDoc(doc(db, 'jobs', job.id), {
      ownerId: job.ownerId,
      title: safeTitle,
      company: safeCompany,
      location: safeLocation,
      portal: job.portal,
      url: (job.url || '').slice(0, 1000),
      normalizedUrl: (job.normalizedUrl || '').slice(0, 1000),
      dedupKey: safeDedup,
      detectedRegion: job.detectedRegion,
      activeRegion: job.activeRegion,
      regionOverride: Boolean(job.regionOverride),
      rawJd: safeRawJd,
      status: job.status,
      fitScore: safeScore,
      verdict: job.verdict,
      appliedAt: (job.appliedAt || '').slice(0, 64),
      ingestedVia: job.ingestedVia,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function updateJobStatusInFirestore(
  jobId: string,
  status: JobRecord['status'],
  appliedAt: string
): Promise<void> {
  const path = `jobs/${jobId}`;
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      status,
      appliedAt: appliedAt.slice(0, 64),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateJobRegionInFirestore(
  jobId: string,
  activeRegion: RegionCode,
  regionOverride: boolean
): Promise<void> {
  const path = `jobs/${jobId}`;
  try {
    await updateDoc(doc(db, 'jobs', jobId), {
      activeRegion,
      regionOverride,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateJobJdInFirestore(
  job: Pick<JobRecord, 'id' | 'title' | 'company' | 'location' | 'portal' | 'url' | 'normalizedUrl' | 'dedupKey' | 'rawJd'>
): Promise<void> {
  const path = `jobs/${job.id}`;
  try {
    await updateDoc(doc(db, 'jobs', job.id), {
      title: job.title.slice(0, 200),
      company: job.company.slice(0, 160),
      location: job.location.slice(0, 160),
      portal: job.portal,
      url: job.url.slice(0, 1000),
      normalizedUrl: job.normalizedUrl.slice(0, 1000),
      dedupKey: job.dedupKey.slice(0, 500),
      rawJd: job.rawJd.slice(0, 40000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteJobInFirestore(jobId: string): Promise<void> {
  const path = `jobs/${jobId}`;
  try {
    await deleteDoc(doc(db, 'jobs', jobId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function saveEvaluationInFirestore(ev: FitEvaluation): Promise<void> {
  const evalPath = `evaluations/${ev.id}`;
  const evalRef = doc(db, 'evaluations', ev.id);
  const safeScore =
    ev.verdict === 'Insufficient Evidence' || ev.overallScore === -1
      ? -1
      : Math.max(1, Math.min(10, Number.isFinite(ev.overallScore) ? ev.overallScore : 5));
  const safeSummary = (ev.oneLineSummary || 'Evaluation completed.').trim().slice(0, 1000);
  const safeSeniority = (ev.seniorityAlignment || 'See evidence matrix for seniority details.').trim().slice(0, 2000);
  const safeLocation = (ev.locationAndVisaCheck || `Checked against ${ev.regionUsed} profile.`).trim().slice(0, 1500);
  const safeMatrix = Array.isArray(ev.evidenceMatrix) ? ev.evidenceMatrix.slice(0, 20) : [];
  const safeStrengths = Array.isArray(ev.strengths) ? ev.strengths.slice(0, 15).map((s) => String(s)) : [];
  const safeRisks = Array.isArray(ev.weaknessesAndRisks)
    ? ev.weaknessesAndRisks.slice(0, 15).map((s) => String(s))
    : [];
  const safeModelUsed = typeof ev.modelUsed === 'string' ? ev.modelUsed.trim().slice(0, 100) : '';
  const safeJudgeNote = typeof ev.judgeNote === 'string' ? ev.judgeNote.trim().slice(0, 1000) : '';
  const optionalAuditFields: Record<string, unknown> = {};
  if (safeModelUsed) optionalAuditFields.modelUsed = safeModelUsed;
  if (safeJudgeNote) optionalAuditFields.judgeNote = safeJudgeNote;
  if (Array.isArray(ev.recommendedCandidates) && ev.recommendedCandidates.length > 0) {
    optionalAuditFields.recommendedCandidates = ev.recommendedCandidates.slice(0, 10).map((c) => ({
      region: String(c.region || '').slice(0, 24),
      label: String(c.label || '').slice(0, 80),
      score:
        c.verdict === 'Insufficient Evidence' || c.score === -1
          ? -1
          : Math.max(1, Math.min(10, Number.isFinite(c.score) ? Number(c.score.toFixed(1)) : 5)),
      verdict: c.verdict,
      oneLineReason: String(c.oneLineReason || '').slice(0, 300),
    }));
  }
  if (ev.confidenceLevel === 'full_jd' || ev.confidenceLevel === 'partial_jd' || ev.confidenceLevel === 'snippet_only') {
    optionalAuditFields.confidenceLevel = ev.confidenceLevel;
  }
  if (ev.eligibilityGates && typeof ev.eligibilityGates === 'object') {
    optionalAuditFields.eligibilityGates = ev.eligibilityGates;
  }
  if (ev.scoreBreakdown && typeof ev.scoreBreakdown === 'object') {
    optionalAuditFields.scoreBreakdown = ev.scoreBreakdown;
  }
  if (ev.atsCoverage && typeof ev.atsCoverage === 'object') {
    optionalAuditFields.atsCoverage = {
      matchedCount: Number(ev.atsCoverage.matchedCount || 0),
      totalCount: Number(ev.atsCoverage.totalCount || 0),
      percentage: Number(ev.atsCoverage.percentage || 0),
      matchedKeywords: ev.atsCoverage.matchedKeywords || [],
      missingKeywords: ev.atsCoverage.missingKeywords || [],
      ...(ev.atsCoverage.method ? { method: ev.atsCoverage.method } : {}),
      ...(ev.atsCoverage.jdHash ? { jdHash: ev.atsCoverage.jdHash } : {}),
      ...(ev.atsCoverage.resumeHash ? { resumeHash: ev.atsCoverage.resumeHash } : {}),
      ...(ev.atsCoverage.supportedMissingKeywords ? { supportedMissingKeywords: ev.atsCoverage.supportedMissingKeywords } : {}),
    };
  }
  if (typeof ev.scoringMethod === 'string' && ev.scoringMethod.trim()) {
    optionalAuditFields.scoringMethod = ev.scoringMethod.trim().slice(0, 60);
  }
  if (Array.isArray(ev.extractedRequirements) && ev.extractedRequirements.length > 0) {
    optionalAuditFields.extractedRequirements = ev.extractedRequirements.slice(0, 20).map((r) => ({
      requirement: String(r.requirement || '').slice(0, 260),
      priority: r.priority === 'nice' ? 'nice' : 'must',
      category: r.category || 'skills',
      ...(Array.isArray(r.matchTerms) && r.matchTerms.length > 0
        ? { matchTerms: r.matchTerms.map((t) => String(t).slice(0, 40)).slice(0, 8) }
        : {}),
    }));
  }
  if (typeof ev.requirementsJdHash === 'string' && ev.requirementsJdHash.trim()) {
    optionalAuditFields.requirementsJdHash = ev.requirementsJdHash.trim().slice(0, 64);
  }
  if (Array.isArray(ev.failedCandidates) && ev.failedCandidates.length > 0) {
    optionalAuditFields.failedCandidates = ev.failedCandidates.slice(0, 10).map((fc) => ({
      region: String(fc.region || '').slice(0, 24),
      label: String(fc.label || '').slice(0, 80),
      error: String(fc.error || '').slice(0, 240),
    }));
  }
  try {
    const existing = await getDoc(evalRef);
    const batch = writeBatch(db);
    // Replace the evaluation snapshot so obsolete optional fields (including old
    // ATS, alternate resumes, and judge warnings) cannot leak into a new result.
    batch.set(evalRef, {
      ownerId: ev.ownerId,
      jobId: ev.jobId,
      regionUsed: ev.regionUsed,
      overallScore: safeScore,
      verdict: ev.verdict,
      oneLineSummary: safeSummary,
      seniorityAlignment: safeSeniority,
      evidenceMatrix: safeMatrix,
      strengths: safeStrengths,
      weaknessesAndRisks: safeRisks,
      locationAndVisaCheck: safeLocation,
      ...optionalAuditFields,
      createdAt: existing.exists() ? existing.data().createdAt : serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'jobs', ev.jobId), {
      fitScore: safeScore,
      verdict: ev.verdict,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, evalPath);
  }
}

export async function saveVariantInFirestore(variant: ResumeVariant): Promise<void> {
  const path = `variants/${variant.id}`;
  const ref = doc(db, 'variants', variant.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        regionUsed: variant.regionUsed,
        tailoredSummary: variant.tailoredSummary.slice(0, 6000),
        prioritizedSkills: variant.prioritizedSkills.slice(0, 40),
        rewrittenBullets: variant.rewrittenBullets.slice(0, 20),
        coverLetter: variant.coverLetter.slice(0, 12000),
        needInputCount: variant.needInputCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: variant.ownerId,
        jobId: variant.jobId,
        regionUsed: variant.regionUsed,
        tailoredSummary: variant.tailoredSummary.slice(0, 6000),
        prioritizedSkills: variant.prioritizedSkills.slice(0, 40),
        rewrittenBullets: variant.rewrittenBullets.slice(0, 20),
        coverLetter: variant.coverLetter.slice(0, 12000),
        needInputCount: variant.needInputCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function savePrepKitInFirestore(prepKit: PrepKit): Promise<void> {
  const path = `prep_kits/${prepKit.id}`;
  const ref = doc(db, 'prep_kits', prepKit.id);
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        regionUsed: prepKit.regionUsed,
        weakTopics: prepKit.weakTopics.slice(0, 15),
        strongTopics: prepKit.strongTopics.slice(0, 15),
        architecturePrompt: prepKit.architecturePrompt,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: prepKit.ownerId,
        jobId: prepKit.jobId,
        regionUsed: prepKit.regionUsed,
        weakTopics: prepKit.weakTopics.slice(0, 15),
        strongTopics: prepKit.strongTopics.slice(0, 15),
        architecturePrompt: prepKit.architecturePrompt,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveWorkspacePreferenceInFirestore(
  uid: string,
  defaultRegionOverride: 'AUTO' | RegionCode
): Promise<void> {
  const path = `workspaces/${uid}`;
  try {
    await updateDoc(doc(db, 'workspaces', uid), {
      defaultRegionOverride,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
