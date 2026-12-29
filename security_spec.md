# Security Specification & Payload-First TDD

## 1. Data Invariants
1. Every document in `workspaces`, `resumes`, `jobs`, `evaluations`, `variants`, and `prep_kits` MUST belong to a verified authenticated user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`).
2. A `FitEvaluation`, `ResumeVariant`, or `PrepKit` CANNOT be created without an existing parent `JobRecord` in `/jobs/{jobId}` owned by the same user.
3. A `BaseResume`'s `region` (`GER` or `IND`) and `ownerId` are immutable after creation to prevent cross-contamination between Germany and India profiles.
4. `createdAt` is immutable and strictly equals `request.time` at creation; `updatedAt` strictly equals `request.time` at creation and on every update.
5. Every document ID must match `^[a-zA-Z0-9_\-]+$` (`<= 128` chars), and every string/list field has an explicit bounded `.size()` constraint.

## 2. The "Dirty Dozen" Malicious Payloads
1. **Unauthenticated Create (`jobs`)**: Creating a job with `request.auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Write (`resumes`)**: Creating a base resume with `email_verified: false` -> `PERMISSION_DENIED`.
3. **Identity Spoofing (`jobs`)**: Creating a job with `ownerId: "victim-uid"` while authenticated as `"attacker-uid"` -> `PERMISSION_DENIED`.
4. **Shadow Field Injection (`jobs`)**: Creating a job with an extra `"isAdmin": true` ghost field -> `PERMISSION_DENIED`.
5. **Path ID Poisoning (`jobs`)**: Writing to `/jobs/invalid$id!with*badchars` or a >128 char ID -> `PERMISSION_DENIED`.
6. **Orphaned Evaluation (`evaluations`)**: Creating an evaluation whose `jobId` does not exist in `/jobs` -> `PERMISSION_DENIED`.
7. **Cross-Tenant Evaluation Link (`evaluations`)**: Creating an evaluation pointing to another user's `jobId` -> `PERMISSION_DENIED`.
8. **Immutable Field Tamper (`resumes`)**: Updating a `BaseResume` to change `region` from `GER` to `IND` -> `PERMISSION_DENIED`.
9. **Timestamp Forgery (`jobs`)**: Creating a job with a backdated `createdAt` not equal to `request.time` -> `PERMISSION_DENIED`.
10. **Blanket List Scraping (`jobs`)**: Listing `/jobs` without `where('ownerId', '==', uid)` -> `PERMISSION_DENIED`.
11. **Value Poisoning / Exhaustion (`resumes`)**: Updating `markdownContent` with a non-string type or >60KB string -> `PERMISSION_DENIED`.
12. **Cross-User Delete (`variants`)**: Deleting another user's `ResumeVariant` document -> `PERMISSION_DENIED`.
