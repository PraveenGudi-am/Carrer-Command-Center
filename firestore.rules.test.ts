// Security Rules Verification Specification for Dirty Dozen Payloads
// Designed for @firebase/rules-unit-testing when local emulator is present,
// and paired with ESLint @firebase/eslint-plugin-security-rules static analysis.

export interface DirtyDozenCase {
  id: string;
  collection: string;
  operation: 'create' | 'update' | 'get' | 'list' | 'delete';
  expected: 'PERMISSION_DENIED';
  description: string;
}

export const dirtyDozenCases: DirtyDozenCase[] = [
  { id: 'DD-01', collection: 'jobs', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Unauthenticated create' },
  { id: 'DD-02', collection: 'resumes', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Unverified email write' },
  { id: 'DD-03', collection: 'jobs', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Spoofed ownerId' },
  { id: 'DD-04', collection: 'jobs', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Shadow ghost field isAdmin' },
  { id: 'DD-05', collection: 'jobs', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Invalid path document ID' },
  { id: 'DD-06', collection: 'evaluations', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Orphaned evaluation without parent job' },
  { id: 'DD-07', collection: 'evaluations', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Cross-tenant jobId link' },
  { id: 'DD-08', collection: 'resumes', operation: 'update', expected: 'PERMISSION_DENIED', description: 'Immutable region tamper GER->IND' },
  { id: 'DD-09', collection: 'jobs', operation: 'create', expected: 'PERMISSION_DENIED', description: 'Forged createdAt timestamp' },
  { id: 'DD-10', collection: 'jobs', operation: 'list', expected: 'PERMISSION_DENIED', description: 'Unscoped blanket list query' },
  { id: 'DD-11', collection: 'resumes', operation: 'update', expected: 'PERMISSION_DENIED', description: 'Oversized >60KB markdownContent' },
  { id: 'DD-12', collection: 'variants', operation: 'delete', expected: 'PERMISSION_DENIED', description: 'Cross-user delete' },
];
