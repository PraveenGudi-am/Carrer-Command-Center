import type { BaseResume, EvidenceMatrixItem, RegionCode } from '../types.ts';

const DEFAULT_FALLBACK_CODES: readonly RegionCode[] = ['P1', 'P2'];

const TRACKED_GROUNDING_TERMS: readonly string[] = [
  'nvidia',
  'orin',
  'tensorrt',
  'cuda',
  'autosar',
  'iso 26262',
  'sotif',
  'iso 21448',
  'aspice',
  'qnx',
  'ros 2',
  'some/ip',
  'snapdragon',
  'qnn',
  'snpe',
  'tvm',
  'openvino',
  'onnx',
  'kubernetes',
  'aws',
  'azure',
  'gcp',
  'pytorch',
  'tensorflow',
  'sap',
  'salesforce',
  'rag',
];

const NEGATION_PATTERN =
  /\b(?:missing|lack|lacks|lacking|no|without|limited|gap|gaps|not|absent|none|zero|unavailable)\b/i;

function escapeRegex(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTermRegex(term: string, global = false): RegExp {
  const escaped = escapeRegex(term);
  return new RegExp(`(?:^|[^a-z0-9])(${escaped})(?:$|[^a-z0-9])`, global ? 'gi' : 'i');
}

function containsTerm(text: string, term: string): boolean {
  if (!text) return false;
  return buildTermRegex(term, false).test(text);
}

function hasPositiveMention(text: string, term: string): boolean {
  if (!text) return false;
  const regex = buildTermRegex(term, true);
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const matchedWordIndex = match.index + match[0].toLowerCase().indexOf(term.toLowerCase());
    const lookbackStart = Math.max(0, matchedWordIndex - 45);
    const rawPrefix = text.slice(lookbackStart, matchedWordIndex);
    // Stop at strong sentence/clause boundaries so a previous sentence's negation doesn't mask a new claim.
    const lastBoundary = Math.max(
      rawPrefix.lastIndexOf('.'),
      rawPrefix.lastIndexOf(';'),
      rawPrefix.lastIndexOf('!'),
      rawPrefix.lastIndexOf('?'),
      rawPrefix.lastIndexOf('\n')
    );
    const clausePrefix = lastBoundary >= 0 ? rawPrefix.slice(lastBoundary + 1) : rawPrefix;
    if (!NEGATION_PATTERN.test(clausePrefix)) {
      return true;
    }
    if (regex.lastIndex === match.index) {
      regex.lastIndex += 1;
    }
  }
  return false;
}

export function getProfileDisplayLabel(
  resume: Pick<BaseResume, 'region' | 'label'> | undefined,
  fallbackCode?: RegionCode
): string {
  const custom = resume?.label?.trim();
  if (custom) return custom;
  const code = resume?.region || fallbackCode || 'P1';
  if (code === 'P1') return 'Profile 1';
  if (code === 'P2') return 'Profile 2';
  return code;
}

export function getResumeRegionGroup(
  resume: Pick<BaseResume, 'region' | 'label' | 'regionGroup'> | undefined,
  fallbackCode?: RegionCode
): string {
  const explicit = resume?.regionGroup?.trim();
  if (explicit) return explicit;
  const code = (resume?.region || fallbackCode || '').toUpperCase();
  if (code === 'GER' || code.startsWith('GER_') || code.startsWith('EU_')) return 'Germany / EU';
  if (code === 'IND' || code.startsWith('IND_')) return 'India';
  if (code === 'P1') return 'Region 1';
  if (code === 'P2') return 'Region 2';
  return getProfileDisplayLabel(resume, fallbackCode);
}

export function getResumeRoleTrack(
  resume: Pick<BaseResume, 'region' | 'label' | 'roleTrack'> | undefined,
  fallbackCode?: RegionCode
): string {
  const explicit = resume?.roleTrack?.trim();
  if (explicit) return explicit;
  return getProfileDisplayLabel(resume, fallbackCode);
}

export function getResumesGroupedByRegion(
  resumes: BaseResume[]
): Array<{ group: string; resumes: BaseResume[] }> {
  const map = new Map<string, { group: string; resumes: BaseResume[] }>();
  for (const r of resumes) {
    const groupLabel = getResumeRegionGroup(r);
    const key = groupLabel.toLowerCase();
    const existing = map.get(key);
    if (existing) {
      existing.resumes.push(r);
    } else {
      map.set(key, { group: groupLabel, resumes: [r] });
    }
  }
  return Array.from(map.values());
}

export function findSiblingResumesInRegion(
  resumes: BaseResume[],
  regionCode: RegionCode
): BaseResume[] {
  const anchor = resumes.find((r) => r.region === regionCode);
  if (!anchor) return [];
  const targetKey = getResumeRegionGroup(anchor).toLowerCase();
  const realSiblings = resumes.filter(
    (r) =>
      getResumeRegionGroup(r).toLowerCase() === targetKey &&
      r.sourceType !== 'seed' &&
      r.markdownContent.trim().length > 0
  );
  if (realSiblings.length === 0) return [anchor];
  // Put anchor first so tie-breaking favors the routed profile.
  return [
    ...realSiblings.filter((r) => r.region === regionCode),
    ...realSiblings.filter((r) => r.region !== regionCode),
  ];
}

export function slugifyProfileCode(label: string, existingCodes: string[]): RegionCode {
  const cleaned = label
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 14);
  const existingSet = new Set(existingCodes.map((c) => c.toUpperCase()));
  const base = cleaned || `P${existingCodes.length + 1}`;
  if (!existingSet.has(base)) return base;
  let i = 2;
  while (existingSet.has(`${base.slice(0, 12)}_${i}`)) {
    i += 1;
  }
  return `${base.slice(0, 12)}_${i}`;
}

export function resolveCanonicalResumeId(ownerId: string, region: RegionCode): string {
  const safeOwner = ownerId.trim() || 'preview';
  return `${safeOwner}_${region}`;
}

export function upsertResumeByRegion(list: BaseResume[], updated: BaseResume): BaseResume[] {
  const idx = list.findIndex((r) => r.region === updated.region);
  if (idx === -1) {
    return [...list, updated];
  }
  return list.map((r, i) => (i === idx ? updated : r));
}

function compareResumePreference(a: BaseResume, b: BaseResume, canonicalId: string): number {
  const aReal = a.sourceType !== 'seed' ? 1 : 0;
  const bReal = b.sourceType !== 'seed' ? 1 : 0;
  if (aReal !== bReal) return bReal - aReal;

  const aTime = a.updatedAtIso || '';
  const bTime = b.updatedAtIso || '';
  if (aTime !== bTime) return bTime.localeCompare(aTime);

  const aCanon = a.id === canonicalId ? 1 : 0;
  const bCanon = b.id === canonicalId ? 1 : 0;
  return bCanon - aCanon;
}

export function ensureBothRegionsPresent(
  resumes: BaseResume[],
  ownerId: string,
  fallbackSeeds: BaseResume[]
): BaseResume[] {
  const safeOwner = ownerId.trim() || 'preview';
  const discoveredCodes = Array.from(new Set(resumes.map((r) => r.region)));
  const fallbackCodes =
    fallbackSeeds.length > 0
      ? fallbackSeeds.map((s) => s.region)
      : [...DEFAULT_FALLBACK_CODES];

  // If user already has saved profiles (e.g. legacy GER/IND or custom P1/US/etc.), keep all of them.
  const targetCodes =
    discoveredCodes.length > 0
      ? Array.from(
          new Set([
            ...discoveredCodes,
            ...fallbackCodes.filter((code) => {
              // Don't force blank P1/P2 next to already-saved GER/IND legacy profiles.
              const hasLegacy = discoveredCodes.includes('GER') && discoveredCodes.includes('IND');
              if (hasLegacy && (code === 'P1' || code === 'P2')) return false;
              return discoveredCodes.length < 2;
            }),
          ])
        )
      : fallbackCodes;

  return targetCodes.map((region) => {
    const canonicalId = resolveCanonicalResumeId(safeOwner, region);
    const candidates = resumes
      .filter((r) => r.region === region)
      .sort((a, b) => compareResumePreference(a, b, canonicalId));
    const existing = candidates[0];
    const fallback = fallbackSeeds.find((r) => r.region === region);
    const source = existing || fallback;
    if (!source) {
      return {
        id: canonicalId,
        ownerId: safeOwner,
        region,
        label: getProfileDisplayLabel(undefined, region),
        routingKeywords: [],
        fileName: `${region}_Resume.pdf`,
        headerLine: '',
        markdownContent: '',
        sourceType: 'seed',
      };
    }
    return {
      ...source,
      ownerId: safeOwner,
      region,
      label: source.label || getProfileDisplayLabel(source, region),
      ...(source.regionGroup?.trim() ? { regionGroup: source.regionGroup.trim() } : {}),
      ...(source.roleTrack?.trim() ? { roleTrack: source.roleTrack.trim() } : {}),
      routingKeywords: Array.isArray(source.routingKeywords) ? source.routingKeywords : [],
      id: canonicalId,
    };
  });
}

export function pickResumesToAutoSync(
  remoteResumes: BaseResume[],
  localBackupResumes: BaseResume[],
  ownerId: string
): { merged: BaseResume[]; toUpload: BaseResume[] } {
  const safeOwner = ownerId.trim() || 'preview';
  const toUpload: BaseResume[] = [];
  const merged = remoteResumes.map((remote) => {
    if (remote.sourceType !== 'seed') {
      return remote;
    }
    const localReal = localBackupResumes.find(
      (b) => b.region === remote.region && b.sourceType !== 'seed' && b.markdownContent.trim().length > 0
    );
    if (!localReal) {
      return remote;
    }
    const promoted: BaseResume = {
      ...localReal,
      ownerId: safeOwner,
      region: remote.region,
      id: resolveCanonicalResumeId(safeOwner, remote.region),
    };
    toUpload.push(promoted);
    return promoted;
  });
  return { merged, toUpload };
}

export function getSeedResumeRegions(resumes: BaseResume[]): RegionCode[] {
  return resumes
    .filter((r) => r.sourceType === 'seed' || r.markdownContent.trim().length === 0)
    .map((r) => r.region);
}

export function auditResumeGrounding(input: {
  resumeText: string;
  oneLineSummary?: string;
  evidenceMatrix?: EvidenceMatrixItem[];
  region?: RegionCode;
}): { unverifiedTerms: string[]; warningNote: string } {
  const resumeText = input.resumeText || '';
  const summaryText = input.oneLineSummary || '';
  const strongEvidenceText = (input.evidenceMatrix || [])
    .filter((item) => item.status === 'Strong Match')
    .map((item) => item.resume_evidence || '')
    .join('\n');

  const unverifiedTerms: string[] = [];
  for (const term of TRACKED_GROUNDING_TERMS) {
    if (containsTerm(resumeText, term)) {
      continue;
    }
    const claimedInStrongMatch = containsTerm(strongEvidenceText, term);
    const claimedInSummary = hasPositiveMention(summaryText, term);
    if (claimedInStrongMatch || claimedInSummary) {
      unverifiedTerms.push(term);
    }
  }

  if (unverifiedTerms.length === 0) {
    return { unverifiedTerms: [], warningNote: '' };
  }

  const label = input.region ? `${input.region} base resume` : 'base resume';
  return {
    unverifiedTerms,
    warningNote: `Grounding warning: [${unverifiedTerms.join(', ')}] not found verbatim in ${label}.`,
  };
}
