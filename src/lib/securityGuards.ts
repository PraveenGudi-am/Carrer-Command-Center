import crypto from 'node:crypto';

export interface FirebaseIdTokenClaims {
  aud?: unknown;
  iss?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  auth_time?: unknown;
  email?: unknown;
  email_verified?: unknown;
  [key: string]: unknown;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSec: number;
}

export interface SlidingWindowRateLimiter {
  check: (key: string, nowMs?: number) => RateLimitResult;
}

export type CertMap = Record<string, string>;
export type FetchCertsFn = (forceRefresh?: boolean) => Promise<CertMap>;

const GOOGLE_SECURETOKEN_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

const MAX_RATE_LIMIT_KEYS = 5000;

export type UserRole = 'admin' | 'user';

export const DEFAULT_ADMIN_EMAILS: readonly string[] = ['gudi.praveen@gmail.com'];
export const DEFAULT_STANDARD_USER_EMAILS: readonly string[] = ['84.satishreddy@gmail.com'];

export function parseEmailAllowlist(raw?: string): Set<string> {
  const out = new Set<string>();
  if (!raw || typeof raw !== 'string') return out;
  for (const part of raw.split(',')) {
    const email = part.trim().toLowerCase();
    if (email && email.includes('@')) {
      out.add(email);
    }
  }
  return out;
}

export function isEmailAllowed(
  email: string | undefined,
  emailVerified: boolean,
  allowlist: Set<string>
): boolean {
  if (!emailVerified) return false;
  if (allowlist.size === 0) return true;
  if (!email || typeof email !== 'string') return false;
  return allowlist.has(email.trim().toLowerCase());
}

export function resolveUserRole(
  email: string | undefined,
  emailVerified: boolean,
  adminEmails: Set<string>,
  standardUserOnlyEmails: Set<string> = new Set(DEFAULT_STANDARD_USER_EMAILS)
): UserRole {
  if (!emailVerified || !email || typeof email !== 'string') return 'user';
  const normalized = email.trim().toLowerCase();
  if (standardUserOnlyEmails.has(normalized)) return 'user';
  return adminEmails.has(normalized) ? 'admin' : 'user';
}

export function buildEffectiveAllowlist(
  ownerAllowlist: Set<string>,
  adminEmails: Set<string>,
  standardUserEmails: Set<string>
): Set<string> {
  if (ownerAllowlist.size === 0) return new Set<string>();
  return new Set<string>([...ownerAllowlist, ...adminEmails, ...standardUserEmails]);
}

export function isSafeHttpUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function sanitizeAckIds(rawIds: unknown, maxCount = 100, maxLength = 128): string[] {
  if (!Array.isArray(rawIds)) return [];
  const out: string[] = [];
  for (const item of rawIds) {
    if (out.length >= maxCount) break;
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed.length >= 1 && trimmed.length <= maxLength) {
      out.push(trimmed);
    }
  }
  return out;
}

export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
}): SlidingWindowRateLimiter {
  const windowMs = Math.max(1000, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const buckets = new Map<string, number[]>();

  const cleanup = (nowMs: number) => {
    const cutoff = nowMs - windowMs;
    for (const [k, timestamps] of buckets.entries()) {
      const kept = timestamps.filter((t) => t > cutoff);
      if (kept.length === 0) {
        buckets.delete(k);
      } else {
        buckets.set(k, kept);
      }
    }
  };

  return {
    check(key: string, nowMs = Date.now()): RateLimitResult {
      const normalizedKey = (key || 'anonymous').slice(0, 200);
      const cutoff = nowMs - windowMs;
      const existing = buckets.get(normalizedKey) || [];
      const active = existing.filter((t) => t > cutoff);

      if (active.length >= maxRequests) {
        buckets.set(normalizedKey, active);
        const oldest = active[0];
        const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
        return {
          allowed: false,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      active.push(nowMs);
      buckets.set(normalizedKey, active);

      if (buckets.size > MAX_RATE_LIMIT_KEYS) {
        cleanup(nowMs);
      }

      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

export function decodeJwtSegment<T = Record<string, unknown>>(segment: string): T | null {
  try {
    if (!segment || typeof segment !== 'string') return null;
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as T;
  } catch {
    return null;
  }
}

export function validateFirebaseClaims(
  claims: FirebaseIdTokenClaims,
  expectedProjectId: string,
  nowSec = Math.floor(Date.now() / 1000)
): { ok: true; user: VerifiedFirebaseUser } | { ok: false; reason: string } {
  const projectId = expectedProjectId.trim();
  if (!projectId) {
    return { ok: false, reason: 'Firebase project ID is not configured.' };
  }

  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  if (claims.aud !== projectId) {
    return { ok: false, reason: 'Invalid token audience.' };
  }
  if (claims.iss !== expectedIssuer) {
    return { ok: false, reason: 'Invalid token issuer.' };
  }
  if (typeof claims.sub !== 'string' || claims.sub.trim().length === 0 || claims.sub.length > 128) {
    return { ok: false, reason: 'Invalid token subject.' };
  }
  if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || claims.exp <= nowSec) {
    return { ok: false, reason: 'Token has expired.' };
  }
  // Allow 60s clock skew for issued-at checks.
  if (typeof claims.iat !== 'number' || !Number.isFinite(claims.iat) || claims.iat > nowSec + 60) {
    return { ok: false, reason: 'Invalid token issued-at timestamp.' };
  }

  const email = typeof claims.email === 'string' ? claims.email : '';
  const emailVerified = claims.email_verified === true;

  return {
    ok: true,
    user: {
      uid: claims.sub,
      email,
      emailVerified,
    },
  };
}

let certCache: { certs: CertMap; fetchedAtMs: number; expiresAtMs: number } | null = null;

function parseMaxAgeSeconds(cacheControl: string | null): number {
  if (!cacheControl) return 3600;
  const match = cacheControl.match(/max-age=(\d+)/i);
  if (!match) return 3600;
  const parsed = Number(match[1]);
  if (!Number.isFinite(parsed)) return 3600;
  return Math.max(60, Math.min(86400, parsed));
}

export async function fetchGoogleSecureTokenCerts(forceRefresh = false): Promise<CertMap> {
  const nowMs = Date.now();
  if (!forceRefresh && certCache && certCache.expiresAtMs > nowMs) {
    return certCache.certs;
  }

  const resp = await fetch(GOOGLE_SECURETOKEN_CERTS_URL, {
    signal: AbortSignal.timeout(8000),
  });
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase signing certificates (HTTP ${resp.status}).`);
  }
  const certs = (await resp.json()) as CertMap;
  const maxAgeSec = parseMaxAgeSeconds(resp.headers.get('cache-control'));
  certCache = {
    certs,
    fetchedAtMs: nowMs,
    expiresAtMs: nowMs + maxAgeSec * 1000,
  };
  return certs;
}

export function resetCertCacheForTesting(): void {
  certCache = null;
}

export async function verifyFirebaseIdToken(
  token: string,
  expectedProjectId: string,
  fetchCertsFn: FetchCertsFn = fetchGoogleSecureTokenCerts,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<{ ok: true; user: VerifiedFirebaseUser } | { ok: false; reason: string }> {
  if (!token || typeof token !== 'string') {
    return { ok: false, reason: 'Missing authentication token.' };
  }
  const parts = token.trim().split('.');
  if (parts.length !== 3) {
    return { ok: false, reason: 'Malformed authentication token.' };
  }
  const [headerSeg, payloadSeg, signatureSeg] = parts;
  const header = decodeJwtSegment<{ alg?: unknown; kid?: unknown }>(headerSeg);
  if (!header || header.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid.trim()) {
    return { ok: false, reason: 'Unsupported token header.' };
  }
  const payload = decodeJwtSegment<FirebaseIdTokenClaims>(payloadSeg);
  if (!payload) {
    return { ok: false, reason: 'Invalid token payload.' };
  }

  const claimCheck = validateFirebaseClaims(payload, expectedProjectId, nowSec);
  if (!claimCheck.ok) {
    return claimCheck;
  }

  let certs: CertMap;
  try {
    certs = await fetchCertsFn(false);
    if (!certs[header.kid]) {
      // One refresh attempt handles Google key rotation cleanly.
      certs = await fetchCertsFn(true);
    }
  } catch {
    return { ok: false, reason: 'Could not verify token signing certificate.' };
  }

  const certPem = certs[header.kid];
  if (!certPem || typeof certPem !== 'string') {
    return { ok: false, reason: 'Unknown token signing key.' };
  }

  try {
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerSeg}.${payloadSeg}`);
    verifier.end();
    const signature = Buffer.from(signatureSeg, 'base64url');
    const validSignature = verifier.verify(certPem, signature);
    if (!validSignature) {
      return { ok: false, reason: 'Invalid token signature.' };
    }
  } catch {
    return { ok: false, reason: 'Token signature verification failed.' };
  }

  return claimCheck;
}
