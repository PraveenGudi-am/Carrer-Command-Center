import type { JobPortal, JobRecord, RegionCode } from '../types.ts';

const VALID_PORTALS: JobPortal[] = [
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

export const ALL_PORTAL_SENDER_DOMAINS: string[] = [
  'linkedin.com',
  'indeed.com',
  'indeed.de',
  'indeed.co.in',
  'indeed.co.uk',
  'indeed.ca',
  'naukri.com',
  'foundit.in',
  'monsterindia.com',
  'stepstone.de',
  'xing.com',
  'glassdoor.com',
  'glassdoor.de',
  'glassdoor.co.in',
  'glassdoor.co.uk',
  'instahyre.com',
  'ziprecruiter.com',
  'dice.com',
  'wellfound.com',
];

export const ALL_PORTAL_SENDERS_QUERY = `(${ALL_PORTAL_SENDER_DOMAINS.map((d) => `from:${d}`).join(' OR ')})`;

export function normalizePortal(raw: string | undefined): JobPortal {
  if (!raw) return 'Other';
  const lower = raw.trim().toLowerCase();
  const match = VALID_PORTALS.find((p) => p.toLowerCase() === lower);
  if (match) return match;
  if (lower.includes('linkedin')) return 'LinkedIn';
  if (lower.includes('indeed')) return 'Indeed';
  if (lower.includes('naukri')) return 'Naukri';
  if (lower.includes('foundit') || lower.includes('monster')) return 'Foundit';
  if (lower.includes('stepstone')) return 'StepStone';
  if (lower.includes('xing')) return 'XING';
  if (lower.includes('glassdoor')) return 'Glassdoor';
  if (lower.includes('instahyre')) return 'Instahyre';
  if (lower.includes('workday') || lower.includes('greenhouse') || lower.includes('lever') || lower.includes('company')) {
    return 'Company Portal';
  }
  return 'Other';
}

export function canonicalizeLinkedInJobUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (host === 'linkedin.com' || host.endsWith('.linkedin.com')) {
      const idMatch =
        parsed.pathname.match(/\/jobs\/view\/(?:[^/]*-)?(\d{7,12})(?:\/|$)/i) ||
        parsed.pathname.match(/\/jobs\/view\/(\d{7,12})/i);
      const currentJobId = parsed.searchParams.get('currentJobId');
      const jobId = idMatch?.[1] || (currentJobId && /^\d{7,12}$/.test(currentJobId) ? currentJobId : '');
      if (jobId) {
        return `https://www.linkedin.com/jobs/view/${jobId}`;
      }
    }
    return trimmed;
  } catch {
    return trimmed;
  }
}

export function normalizeJobUrl(rawUrl: string): string {
  const canonical = canonicalizeLinkedInJobUrl(rawUrl);
  const trimmed = canonical.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    const trackingParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'trk',
      'trackingId',
      'refId',
      'currentJobId',
      'eBP',
      'fbclid',
      'gclid',
      'midToken',
      'midSig',
      'trkEmail',
      'lipi',
    ];
    for (const key of trackingParams) {
      parsed.searchParams.delete(key);
    }
    parsed.hash = '';
    const pathname = parsed.pathname.replace(/\/+$/, '');
    const search = parsed.searchParams.toString();
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${pathname}${search ? `?${search}` : ''}`;
  } catch {
    return trimmed.toLowerCase().replace(/\/+$/, '');
  }
}

export function buildDedupKey(company: string, title: string, location: string): string {
  const norm = (val: string) =>
    val
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
      .replace(/\s+/g, '-');
  return `${norm(company)}__${norm(title)}__${norm(location)}`.slice(0, 480);
}

const INDIA_LOCATIONS = [
  'india',
  'bengaluru',
  'bangalore',
  'hyderabad',
  'pune',
  'chennai',
  'mumbai',
  'gurgaon',
  'gurugram',
  'noida',
  'delhi',
  'kochi',
  'ahmedabad',
  'kolkata',
  'karnataka',
  'telangana',
  'maharashtra',
  'tamil nadu',
];

const GERMANY_EU_LOCATIONS = [
  'germany',
  'deutschland',
  'munich',
  'münchen',
  'berlin',
  'stuttgart',
  'frankfurt',
  'hamburg',
  'wolfsburg',
  'ingolstadt',
  'karlsruhe',
  'düsseldorf',
  'cologne',
  'köln',
  'nuremberg',
  'nürnberg',
  'aachen',
  'regensburg',
  'ulm',
  'austria',
  'switzerland',
  'zurich',
  'vienna',
  'dach',
  'eu',
  'europe',
];

export interface ProfileRoutingCandidate {
  region: RegionCode;
  label?: string;
  regionGroup?: string;
  routingKeywords?: string[];
  headerLine?: string;
}

export function detectTargetRegion(
  location: string,
  portal: JobPortal | string,
  url: string = '',
  rawJd: string = '',
  profiles: ProfileRoutingCandidate[] = []
): RegionCode {
  const locLower = location.toLowerCase();
  const urlLower = url.toLowerCase();
  const portalLower = String(portal).toLowerCase();
  const jdSnippet = rawJd.slice(0, 1200).toLowerCase();
  const combinedHaystack = `${locLower} ${urlLower} ${portalLower} ${jdSnippet}`;

  // 1. Custom profile routing keywords take top priority.
  if (profiles.length > 0) {
    let bestCode: RegionCode | null = null;
    let bestScore = 0;

    for (const p of profiles) {
      const keywords = (p.routingKeywords || [])
        .map((k) => k.trim().toLowerCase())
        .filter((k) => k.length >= 2);
      if (keywords.length === 0) continue;

      let score = 0;
      for (const kw of keywords) {
        if (locLower.includes(kw)) score += 3;
        else if (urlLower.includes(kw) || portalLower.includes(kw)) score += 2;
        else if (jdSnippet.includes(kw)) score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestCode = p.region;
      }
    }

    if (bestCode) {
      return bestCode;
    }
  }

  const availableCodes = profiles.map((p) => p.region);
  const hasLegacyGerInd =
    availableCodes.length === 0 ||
    (availableCodes.includes('GER') && availableCodes.includes('IND'));

  // 2. Smart regional defaults only when using GER/IND profiles (or no profiles passed).
  if (hasLegacyGerInd) {
    if (INDIA_LOCATIONS.some((kw) => locLower.includes(kw))) {
      return 'IND';
    }
    if (GERMANY_EU_LOCATIONS.some((kw) => locLower.includes(kw))) {
      return 'GER';
    }
    if (
      portalLower === 'naukri' ||
      portalLower === 'foundit' ||
      portalLower === 'instahyre' ||
      urlLower.includes('naukri.com') ||
      urlLower.includes('foundit.in') ||
      urlLower.includes('monsterindia.com') ||
      urlLower.includes('instahyre.com') ||
      urlLower.includes('indeed.co.in')
    ) {
      return 'IND';
    }
    if (
      portalLower === 'stepstone' ||
      portalLower === 'xing' ||
      urlLower.includes('stepstone.de') ||
      urlLower.includes('xing.com') ||
      urlLower.includes('indeed.de') ||
      urlLower.includes('.de/')
    ) {
      return 'GER';
    }
    if (INDIA_LOCATIONS.some((kw) => jdSnippet.includes(kw))) {
      return 'IND';
    }
    if (GERMANY_EU_LOCATIONS.some((kw) => jdSnippet.includes(kw))) {
      return 'GER';
    }
  }

  // 3. Fallback: match against profile regionGroup / label tokens if present, otherwise first available profile.
  for (const p of profiles) {
    const tokens = `${p.regionGroup || ''} ${p.label || ''}`
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !['profile', 'region', 'track', 'resume'].includes(t));
    if (tokens.some((t) => combinedHaystack.includes(t))) {
      return p.region;
    }
  }

  return profiles[0]?.region || (hasLegacyGerInd ? 'GER' : 'P1');
}

export function findDuplicateJob(
  existingJobs: JobRecord[],
  candidate: { normalizedUrl: string; dedupKey: string }
): JobRecord | undefined {
  return existingJobs.find((job) => {
    if (candidate.normalizedUrl && job.normalizedUrl && job.normalizedUrl === candidate.normalizedUrl) {
      return true;
    }
    return job.dedupKey === candidate.dedupKey;
  });
}

export function countNeedInputTags(text: string): number {
  const matches = text.match(/\[NEED INPUT[^\]]*\]/gi);
  return matches ? matches.length : 0;
}

export function sanitizeExternalUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
