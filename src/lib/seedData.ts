import type { BaseResume, FitEvaluation, JobRecord } from '../types.ts';

/**
 * Generic, PII-free starter resume profiles.
 * New workspaces start completely blank — users rename profiles, add target locations/keywords,
 * and upload their own resumes.
 */
export function getSeedResumes(ownerId: string): BaseResume[] {
  const safeOwner = ownerId.trim() || 'pending';
  return [
    {
      id: `${safeOwner}_P1`,
      ownerId: safeOwner,
      region: 'P1',
      label: 'Profile 1',
      routingKeywords: [],
      fileName: 'Profile_1_Resume.pdf',
      headerLine: '',
      sourceType: 'seed',
      markdownContent: '',
    },
    {
      id: `${safeOwner}_P2`,
      ownerId: safeOwner,
      region: 'P2',
      label: 'Profile 2',
      routingKeywords: [],
      fileName: 'Profile_2_Resume.pdf',
      headerLine: '',
      sourceType: 'seed',
      markdownContent: '',
    },
  ];
}

export function getSeedJobs(_ownerId: string): JobRecord[] {
  return [];
}

export function getSeedEvaluations(_ownerId: string): FitEvaluation[] {
  return [];
}
