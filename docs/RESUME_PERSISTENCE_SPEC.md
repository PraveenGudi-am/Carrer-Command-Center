# Base Resume Persistence, Sync & Grounding Guard Specification (SDD)

Version: 1.0
Scope: `src/lib/resumeGuards.ts`, `src/lib/firestoreStore.ts`, `src/App.tsx`, `src/components/BaseResumesView.tsx`, `src/components/IngestionHubView.tsx`, `server.ts`, `tests/resumeGuards.test.ts`.

---

## 1. Root Causes Fixed

1. **Permission Denied on `resumes/preview_GER`**: `handleSaveResume` previously forwarded `updated.id` directly from React state. When `resumes` still held `preview_GER` / `preview_IND` (initial seed state before auth hydration or partial workspace state), signed-in writes hit `resumes/preview_GER`, failing Firestore ownership rules (`isOwner(existing())`).
2. **Stale Editor Drafts**: `BaseResumesView` initialized `drafts` via `useState(() => ...)` only once on mount and never re-synced when real Firestore resumes loaded.
3. **Silent Placeholder (`seed`) Evaluations**: Nothing warned the user when evaluating real LinkedIn alerts against Turn-1 mock seed resumes (`sourceType === 'seed'`).
4. **Silent Unsaved PDF Uploads**: Extracting a PDF filled the editor draft, requiring a manual click on **Save Profile** with no persistent unsaved indicator.
5. **Unchecked Claimed Tech Terms**: Evaluations could mention skills copied from a JD (e.g., `NVIDIA Orin`, `TensorRT`, `AUTOSAR`) without deterministic verification against `baseResume.markdownContent`.

---

## 2. Canonical Resume ID & Upsert Contract

- `resolveCanonicalResumeId(ownerId: string, region: RegionCode): string`
  - Returns `${safeOwner}_${region}` where `safeOwner` is trimmed and non-empty (`'preview'` when signed out).
  - Signed-in saves **MUST NEVER** write to `resumes/preview_GER` or `resumes/preview_IND`.
- `upsertResumeByRegion(list: BaseResume[], updated: BaseResume): BaseResume[]`
  - Replaces the entry with matching `region` if present; otherwise appends `updated` (never silently drops).
- `ensureBothRegionsPresent(resumes: BaseResume[], ownerId: string, fallbackSeeds: BaseResume[]): BaseResume[]`
  - Guarantees both `GER` and `IND` exist with canonical `${ownerId}_${region}` IDs when signed in.
- Firestore write path (`saveResumeInFirestore`):
  - Always writes to `resumes/${resolveCanonicalResumeId(resume.ownerId, resume.region)}`.
  - Uses `updateDoc` first (no read needed); if error code is `not-found` or `permission-denied` due to missing doc check? Wait: only retry `setDoc` on `not-found` (`updateDoc` on a non-existent doc with owner rules can return `not-found` or `permission-denied` on Firestore — test cleanly, or keep `setDoc` when creating!).
  - Note on Firestore rules: `allow update` requires `createdAt == existing().createdAt` and `allow create` requires `createdAt == request.time`. If `updateDoc` returns `not-found`, call `setDoc` with `createdAt: serverTimestamp()`.

---

## 3. Seed & Unsaved UI Warning Contract

- `getSeedResumeRegions(resumes: BaseResume[]): RegionCode[]`
  - Returns every region whose `sourceType === 'seed'`.
- When `getSeedResumeRegions(resumes).length > 0`:
  - **Base Resumes** displays a prominent amber banner identifying which region(s) still contain **sample mock data** (`Munich Automotive Tech GmbH` / `NVIDIA DRIVE Orin`).
  - **Ingestion Hub** displays a prominent amber banner warning that evaluations will run against sample placeholder text until the real resume is uploaded and saved.
- `BaseResumesView` tracks `dirtyRegions`:
  - Any edit or PDF/Markdown upload marks that region dirty and shows an **Unsaved changes** badge until **Save Profile** succeeds.
  - When `resumes` prop updates (e.g., Firestore loads after sign-in), `drafts` automatically re-syncs for every region that is **not** currently dirty.
- Signed-in vs signed-out:
  - In preview mode (signed out), show a clear notice that uploaded resumes are only kept for the current tab until signed in with Google.

---

## 4. Deterministic Grounding Audit (`auditResumeGrounding`)

- Pure function checking whether high-signal technical terms mentioned in an evaluation's `oneLineSummary` or `Strong Match` / `Partial` `resume_evidence` strings actually appear in `baseResume.markdownContent` (case-insensitive, word-boundary safe).
- Tracked high-signal terms include: `nvidia`, `orin`, `tensorrt`, `cuda`, `autosar`, `iso 26262`, `sotif`, `iso 21448`, `aspice`, `qnx`, `ros 2`, `some/ip`, `snapdragon`, `qnn`, `snpe`, `tvm`, `openvino`, `onnx`, `kubernetes`, `aws`, `azure`, `gcp`, `pytorch`, `tensorflow`, `sap`, `salesforce`, `rag`.
- Any term claimed as verified in `resume_evidence` (for `Strong Match` items) or `oneLineSummary` that does **not** appear in `baseResume.markdownContent` is returned in `unverifiedTerms[]`.
- `/api/jobs/evaluate` appends `Grounding warning: [<terms>] not found verbatim in ${region} base resume.` to `judgeNote` whenever `unverifiedTerms.length > 0`.

---

## 5. Acceptance Criteria

- [ ] `resolveCanonicalResumeId('1hiGRWxetdfSfOM1Y1Q8ytacwI13', 'GER')` returns `'1hiGRWxetdfSfOM1Y1Q8ytacwI13_GER'`.
- [ ] Signed-in `handleSaveResume` NEVER writes to `resumes/preview_GER` or `resumes/preview_IND`.
- [ ] `upsertResumeByRegion` adds missing region instead of dropping silently.
- [ ] `getSeedResumeRegions` detects `sourceType === 'seed'` accurately.
- [ ] `auditResumeGrounding` flags `NVIDIA`, `Orin`, `TensorRT` when absent from resume text and stays silent when present.
- [ ] `BaseResumesView` auto-syncs clean drafts when Firestore resumes load, shows **Unsaved changes** on PDF upload, and warns loudly on `seed` resumes.
- [ ] `IngestionHubView` warns loudly if either `GER` or `IND` is still a `seed` resume.
