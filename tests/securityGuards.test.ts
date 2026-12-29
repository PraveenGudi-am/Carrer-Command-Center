import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import {
  DEFAULT_ADMIN_EMAILS,
  DEFAULT_STANDARD_USER_EMAILS,
  buildEffectiveAllowlist,
  createRateLimiter,
  isEmailAllowed,
  isSafeHttpUrl,
  parseEmailAllowlist,
  resolveUserRole,
  sanitizeAckIds,
  validateFirebaseClaims,
  verifyFirebaseIdToken,
} from '../src/lib/securityGuards.ts';

function signTestJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKeyPem: string
): string {
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  const sig = signer.sign(privateKeyPem).toString('base64url');
  return `${h}.${p}.${sig}`;
}

test('parseEmailAllowlist trims, lowercases, and ignores invalid entries', () => {
  const set = parseEmailAllowlist(' Alice@Gmail.com , , not-an-email, bob@example.org ');
  assert.equal(set.size, 2);
  assert.equal(set.has('alice@gmail.com'), true);
  assert.equal(set.has('bob@example.org'), true);
  assert.equal(parseEmailAllowlist('').size, 0);
});

test('isEmailAllowed enforces verified email and optional allowlist', () => {
  const empty = parseEmailAllowlist('');
  assert.equal(isEmailAllowed('anyone@gmail.com', true, empty), true);
  assert.equal(isEmailAllowed('anyone@gmail.com', false, empty), false);

  const restricted = parseEmailAllowlist('owner@gmail.com');
  assert.equal(isEmailAllowed('OWNER@gmail.com', true, restricted), true);
  assert.equal(isEmailAllowed('owner@gmail.com', false, restricted), false);
  assert.equal(isEmailAllowed('other@gmail.com', true, restricted), false);
  assert.equal(isEmailAllowed(undefined, true, restricted), false);
});

test('createRateLimiter allows up to maxRequests then blocks with retryAfterSec until window slides', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  assert.equal(limiter.check('user-1', 1000).allowed, true);
  assert.equal(limiter.check('user-1', 2000).allowed, true);

  const blocked = limiter.check('user-1', 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  // Separate user is unaffected
  assert.equal(limiter.check('user-2', 3000).allowed, true);

  // After window slides past first request (1000 + 10000 = 11000)
  assert.equal(limiter.check('user-1', 11_001).allowed, true);
});

test('isSafeHttpUrl allows http/https and rejects javascript/data/invalid URLs', () => {
  assert.equal(isSafeHttpUrl('https://www.linkedin.com/jobs/view/123'), true);
  assert.equal(isSafeHttpUrl('http://example.com/job'), true);
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), false);
  assert.equal(isSafeHttpUrl('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeHttpUrl('not-a-url'), false);
});

test('sanitizeAckIds filters non-strings, empties, oversized IDs, and caps length', () => {
  const tooMany = Array.from({ length: 120 }, (_, i) => `id_${i}`);
  assert.equal(sanitizeAckIds(tooMany).length, 100);
  assert.deepEqual(sanitizeAckIds([' wh_1 ', '', 42, null, 'a'.repeat(129), 'wh_2']), [
    'wh_1',
    'wh_2',
  ]);
  assert.deepEqual(sanitizeAckIds('not-an-array'), []);
});

test('validateFirebaseClaims validates audience, issuer, subject, exp, and iat', () => {
  const now = 1_700_000_000;
  const projectId = 'gen-lang-client-0673607846';
  const valid = {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'uid_abc123',
    exp: now + 3600,
    iat: now - 10,
    email: 'owner@gmail.com',
    email_verified: true,
  };

  const ok = validateFirebaseClaims(valid, projectId, now);
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.user.uid, 'uid_abc123');
    assert.equal(ok.user.email, 'owner@gmail.com');
    assert.equal(ok.user.emailVerified, true);
  }

  assert.equal(validateFirebaseClaims({ ...valid, aud: 'wrong-project' }, projectId, now).ok, false);
  assert.equal(
    validateFirebaseClaims({ ...valid, iss: 'https://evil.example.com' }, projectId, now).ok,
    false
  );
  assert.equal(validateFirebaseClaims({ ...valid, sub: '' }, projectId, now).ok, false);
  assert.equal(validateFirebaseClaims({ ...valid, exp: now - 1 }, projectId, now).ok, false);
  assert.equal(validateFirebaseClaims({ ...valid, iat: now + 120 }, projectId, now).ok, false);
});

test('verifyFirebaseIdToken verifies valid RS256 signature and rejects tampered or unknown-kid tokens', async () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const otherPair = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  const now = 1_700_000_000;
  const projectId = 'gen-lang-client-0673607846';
  const payload = {
    aud: projectId,
    iss: `https://securetoken.google.com/${projectId}`,
    sub: 'user_42',
    exp: now + 1800,
    iat: now - 5,
    email: 'owner@gmail.com',
    email_verified: true,
  };

  const validJwt = signTestJwt({ alg: 'RS256', kid: 'kid-1' }, payload, privateKey);
  const wrongKeyJwt = signTestJwt({ alg: 'RS256', kid: 'kid-1' }, payload, otherPair.privateKey);
  const unknownKidJwt = signTestJwt({ alg: 'RS256', kid: 'kid-missing' }, payload, privateKey);
  const hs256Jwt = `${Buffer.from(JSON.stringify({ alg: 'HS256', kid: 'kid-1' })).toString('base64url')}.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

  const fetchCerts = async () => ({ 'kid-1': publicKey });

  const goodRes = await verifyFirebaseIdToken(validJwt, projectId, fetchCerts, now);
  assert.equal(goodRes.ok, true);
  if (goodRes.ok) {
    assert.equal(goodRes.user.uid, 'user_42');
  }

  const badSig = await verifyFirebaseIdToken(wrongKeyJwt, projectId, fetchCerts, now);
  assert.equal(badSig.ok, false);

  const missingKid = await verifyFirebaseIdToken(unknownKidJwt, projectId, fetchCerts, now);
  assert.equal(missingKid.ok, false);

  const wrongAlg = await verifyFirebaseIdToken(hs256Jwt, projectId, fetchCerts, now);
  assert.equal(wrongAlg.ok, false);
});

test('resolveUserRole keeps 84.satishreddy@gmail.com strictly as user (never admin)', () => {
  const admins = new Set(DEFAULT_ADMIN_EMAILS);
  const standardUsers = new Set(DEFAULT_STANDARD_USER_EMAILS);

  assert.equal(resolveUserRole('gudi.praveen@gmail.com', true, admins, standardUsers), 'admin');
  assert.equal(resolveUserRole('GUDI.PRAVEEN@GMAIL.COM', true, admins, standardUsers), 'admin');
  assert.equal(resolveUserRole('gudi.praveen@gmail.com', false, admins, standardUsers), 'user');

  // Even if mistakenly added to adminEmails, explicit standard-user-only guard keeps it as user.
  const adminsWithMistake = new Set([...DEFAULT_ADMIN_EMAILS, '84.satishreddy@gmail.com']);
  assert.equal(resolveUserRole('84.satishreddy@gmail.com', true, admins, standardUsers), 'user');
  assert.equal(
    resolveUserRole('84.SATISHREDDY@gmail.com', true, adminsWithMistake, standardUsers),
    'user'
  );
  assert.equal(resolveUserRole('newcomer@example.com', true, admins, standardUsers), 'user');
});

test('buildEffectiveAllowlist stays open when owner allowlist is empty and preserves user access when restricted', () => {
  const admins = new Set(DEFAULT_ADMIN_EMAILS);
  const users = new Set(DEFAULT_STANDARD_USER_EMAILS);

  const open = buildEffectiveAllowlist(new Set(), admins, users);
  assert.equal(open.size, 0);
  assert.equal(isEmailAllowed('newcomer@example.com', true, open), true);

  const restricted = buildEffectiveAllowlist(parseEmailAllowlist('owner@example.com'), admins, users);
  assert.equal(isEmailAllowed('gudi.praveen@gmail.com', true, restricted), true);
  assert.equal(isEmailAllowed('84.satishreddy@gmail.com', true, restricted), true);
  assert.equal(isEmailAllowed('owner@example.com', true, restricted), true);
  assert.equal(isEmailAllowed('stranger@example.com', true, restricted), false);
});

