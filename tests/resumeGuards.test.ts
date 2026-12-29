import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  auditResumeGrounding,
  ensureBothRegionsPresent,
  findSiblingResumesInRegion,
  getProfileDisplayLabel,
  getResumeRegionGroup,
  getResumeRoleTrack,
  getResumesGroupedByRegion,
  getSeedResumeRegions,
  pickResumesToAutoSync,
  resolveCanonicalResumeId,
  slugifyProfileCode,
  upsertResumeByRegion,
} from '../src/lib/resumeGuards.ts';
import {
  ALL_PORTAL_SENDERS_QUERY,
  detectTargetRegion,
} from '../src/lib/regionAndDedup.ts';
import type { BaseResume } from '../src/types.ts';

function makeResume(overrides: Partial<BaseResume>): BaseResume {
  return {
    id: 'u1_GER',
    ownerId: 'u1',
    region: 'GER',
    fileName: 'GER.pdf',
    headerLine: 'Munich, Germany | EU Residence Permit',
    markdownContent: 'Senior Embedded Engineer with C++20 and Linux experience.',
    sourceType: 'pdf_extracted',
    ...overrides,
  };
}

describe('resolveCanonicalResumeId (fixes resumes/preview_GER bug)', () => {
  it('always builds ${ownerId}_${region} for signed-in users', () => {
    assert.equal(
      resolveCanonicalResumeId('1hiGRWxetdfSfOM1Y1Q8ytacwI13', 'GER'),
      '1hiGRWxetdfSfOM1Y1Q8ytacwI13_GER'
    );
    assert.equal(
      resolveCanonicalResumeId('1hiGRWxetdfSfOM1Y1Q8ytacwI13', 'IND'),
      '1hiGRWxetdfSfOM1Y1Q8ytacwI13_IND'
    );
  });

  it('falls back to preview_${region} only when ownerId is blank', () => {
    assert.equal(resolveCanonicalResumeId('', 'GER'), 'preview_GER');
    assert.equal(resolveCanonicalResumeId('   ', 'IND'), 'preview_IND');
  });
});

describe('upsertResumeByRegion & ensureBothRegionsPresent', () => {
  it('replaces existing region without duplicating', () => {
    const updated = makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER', fileName: 'real.pdf' });
    const result = upsertResumeByRegion(
      [makeResume({ region: 'GER', fileName: 'seed.pdf' }), makeResume({ id: 'u1_IND', region: 'IND' })],
      updated
    );
    assert.equal(result.length, 2);
    assert.equal(result.find((r) => r.region === 'GER')?.fileName, 'real.pdf');
  });

  it('appends region when list is empty or missing that region', () => {
    const updated = makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER' });
    assert.equal(upsertResumeByRegion([], updated).length, 1);
  });

  it('guarantees both GER and IND exist with canonical IDs', () => {
    const seeds = [
      makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER', sourceType: 'seed' }),
      makeResume({ id: 'u1_IND', ownerId: 'u1', region: 'IND', sourceType: 'seed' }),
    ];
    const result = ensureBothRegionsPresent(
      [makeResume({ id: 'preview_GER', ownerId: 'u1', region: 'GER', fileName: 'real.pdf' })],
      'u1',
      seeds
    );
    assert.equal(result.length, 2);
    assert.equal(result.find((r) => r.region === 'GER')?.id, 'u1_GER');
    assert.equal(result.find((r) => r.region === 'GER')?.fileName, 'real.pdf');
    assert.equal(result.find((r) => r.region === 'IND')?.id, 'u1_IND');
    assert.equal(result.find((r) => r.region === 'IND')?.sourceType, 'seed');
  });

  it('prefers non-seed real resumes over older seed duplicates for the same region', () => {
    const result = ensureBothRegionsPresent(
      [
        makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER', fileName: 'seed.pdf', sourceType: 'seed' }),
        makeResume({ id: 'legacy_GER', ownerId: 'u1', region: 'GER', fileName: 'real.pdf', sourceType: 'pdf_extracted' }),
        makeResume({ id: 'u1_IND', ownerId: 'u1', region: 'IND', fileName: 'old.pdf', sourceType: 'markdown', updatedAtIso: '2026-12-01T00:00:00.000Z' }),
        makeResume({ id: 'u1_IND', ownerId: 'u1', region: 'IND', fileName: 'newer.pdf', sourceType: 'pdf_extracted', updatedAtIso: '2026-12-20T00:00:00.000Z' }),
      ],
      'u1',
      []
    );
    assert.equal(result.find((r) => r.region === 'GER')?.fileName, 'real.pdf');
    assert.equal(result.find((r) => r.region === 'GER')?.sourceType, 'pdf_extracted');
    assert.equal(result.find((r) => r.region === 'GER')?.id, 'u1_GER');
    assert.equal(result.find((r) => r.region === 'IND')?.fileName, 'newer.pdf');
  });
});

describe('pickResumesToAutoSync', () => {
  it('promotes local non-seed backups only for regions still marked seed in Firestore', () => {
    const remote = [
      makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER', fileName: 'seed_ger.pdf', sourceType: 'seed' }),
      makeResume({ id: 'u1_IND', ownerId: 'u1', region: 'IND', fileName: 'remote_ind.pdf', sourceType: 'pdf_extracted' }),
    ];
    const localBackup = [
      makeResume({ id: 'preview_GER', ownerId: 'preview', region: 'GER', fileName: 'my_real_ger.pdf', sourceType: 'pdf_extracted', markdownContent: 'Real GER resume' }),
      makeResume({ id: 'preview_IND', ownerId: 'preview', region: 'IND', fileName: 'stale_local_ind.pdf', sourceType: 'pdf_extracted', markdownContent: 'Older local IND' }),
    ];
    const { merged, toUpload } = pickResumesToAutoSync(remote, localBackup, 'u1');
    assert.equal(toUpload.length, 1);
    assert.equal(toUpload[0].id, 'u1_GER');
    assert.equal(toUpload[0].ownerId, 'u1');
    assert.equal(toUpload[0].fileName, 'my_real_ger.pdf');
    assert.equal(merged.find((r) => r.region === 'GER')?.fileName, 'my_real_ger.pdf');
    assert.equal(merged.find((r) => r.region === 'IND')?.fileName, 'remote_ind.pdf');
  });

  it('never uploads local seed placeholders', () => {
    const remote = [makeResume({ id: 'u1_GER', ownerId: 'u1', region: 'GER', sourceType: 'seed' })];
    const localBackup = [makeResume({ id: 'preview_GER', ownerId: 'preview', region: 'GER', sourceType: 'seed' })];
    const { toUpload } = pickResumesToAutoSync(remote, localBackup, 'u1');
    assert.equal(toUpload.length, 0);
  });
});

describe('getSeedResumeRegions', () => {
  it('detects seed placeholder resumes accurately', () => {
    assert.deepEqual(
      getSeedResumeRegions([
        makeResume({ region: 'GER', sourceType: 'seed' }),
        makeResume({ region: 'IND', sourceType: 'pdf_extracted' }),
      ]),
      ['GER']
    );
    assert.deepEqual(
      getSeedResumeRegions([
        makeResume({ region: 'GER', sourceType: 'pdf_extracted' }),
        makeResume({ region: 'IND', sourceType: 'markdown' }),
      ]),
      []
    );
  });
});

describe('auditResumeGrounding (hallucination / JD leakage detector)', () => {
  it('flags NVIDIA, Orin, TensorRT, AUTOSAR when absent from resume text', () => {
    const audit = auditResumeGrounding({
      resumeText: 'Principal Embedded Architect. 11+ years C++17, Embedded Linux, QNX, camera perception.',
      oneLineSummary:
        'An exceptional match featuring direct NVIDIA Orin, TensorRT, AUTOSAR, and ISO 26262 experience.',
      evidenceMatrix: [
        {
          requirement: 'NVIDIA DRIVE Orin & TensorRT',
          status: 'Strong Match',
          resume_evidence: 'Built inference stack on NVIDIA Orin with TensorRT.',
          notes: 'Matched',
        },
        {
          requirement: 'QNX real-time OS',
          status: 'Strong Match',
          resume_evidence: 'Hands-on QNX development.',
          notes: 'Matched',
        },
      ],
    });
    assert.ok(audit.unverifiedTerms.includes('nvidia'));
    assert.ok(audit.unverifiedTerms.includes('orin'));
    assert.ok(audit.unverifiedTerms.includes('tensorrt'));
    assert.ok(audit.unverifiedTerms.includes('autosar'));
    assert.ok(audit.unverifiedTerms.includes('iso 26262'));
    assert.ok(!audit.unverifiedTerms.includes('qnx'));
    assert.ok(audit.warningNote.includes('tensorrt'));
  });

  it('stays silent when all claimed terms actually appear in the resume', () => {
    const audit = auditResumeGrounding({
      resumeText: 'Experience with NVIDIA DRIVE Orin, TensorRT INT8, AUTOSAR Adaptive, and ISO 26262 ASIL-B.',
      oneLineSummary: 'Direct match on NVIDIA Orin, TensorRT, AUTOSAR, and ISO 26262.',
      evidenceMatrix: [
        {
          requirement: 'TensorRT',
          status: 'Strong Match',
          resume_evidence: 'TensorRT INT8 optimization',
          notes: 'Matched',
        },
      ],
    });
    assert.deepEqual(audit.unverifiedTerms, []);
    assert.equal(audit.warningNote, '');
  });

  it('does NOT flag Gap items that mention missing JD requirements honestly', () => {
    const audit = auditResumeGrounding({
      resumeText: 'Embedded C++20 architect working on QNX.',
      oneLineSummary: 'Strong embedded background, missing AWS and Kubernetes.',
      evidenceMatrix: [
        {
          requirement: 'AWS & Kubernetes',
          status: 'Gap',
          resume_evidence: '[NEED INPUT] Not present in resume.',
          notes: 'Missing cloud skills.',
        },
      ],
    });
    assert.deepEqual(audit.unverifiedTerms, []);
  });
});

describe('Generic multi-profile helpers & custom routing', () => {
  it('formats display labels preferring custom label, then legacy name, then code', () => {
    assert.equal(
      getProfileDisplayLabel(makeResume({ region: 'UK', label: 'London Backend' })),
      'London Backend'
    );
    assert.equal(
      getProfileDisplayLabel(makeResume({ region: 'P1', label: '' })),
      'Profile 1'
    );
    assert.equal(getProfileDisplayLabel(undefined, 'CA'), 'CA');
  });

  it('generates valid unique profile codes matching Firestore rules', () => {
    const existing = ['P1', 'P2', 'UK_REMOTE'];
    const code1 = slugifyProfileCode('UK Remote', existing);
    assert.match(code1, /^[a-zA-Z0-9_-]{1,24}$/);
    assert.ok(!existing.includes(code1));
    const code2 = slugifyProfileCode('Canada Data Lead!', []);
    assert.match(code2, /^[a-zA-Z0-9_-]{1,24}$/);
  });

  it('preserves custom profiles without forcing GER/IND when user already saved custom profiles', () => {
    const saved = [
      makeResume({ id: 'u1_P1', region: 'P1', label: 'UK Backend', sourceType: 'pdf_extracted' }),
      makeResume({ id: 'u1_P2', region: 'P2', label: 'Remote Product', sourceType: 'pdf_extracted' }),
    ];
    const result = ensureBothRegionsPresent(saved, 'u1', []);
    assert.equal(result.length, 2);
    assert.deepEqual(
      result.map((r) => r.region),
      ['P1', 'P2']
    );
  });

  it('routes jobs using custom profile routingKeywords before falling back to first profile', () => {
    const profiles = [
      makeResume({
        id: 'u1_US',
        region: 'US',
        label: 'United States',
        routingKeywords: ['austin', 'seattle', 'new york', 'usa'],
      }),
      makeResume({
        id: 'u1_UK',
        region: 'UK',
        label: 'United Kingdom',
        routingKeywords: ['london', 'manchester', 'united kingdom', 'uk'],
      }),
    ];
    assert.equal(
      detectTargetRegion('London, United Kingdom', 'LinkedIn', 'https://www.linkedin.com/jobs/1', '', profiles),
      'UK'
    );
    assert.equal(
      detectTargetRegion('Seattle, WA, USA', 'Indeed', 'https://www.indeed.com/jobs/2', '', profiles),
      'US'
    );
    assert.equal(
      detectTargetRegion('Unspecified Remote', 'Other', '', '', profiles),
      'US'
    );
  });

  it('includes regional portal domains in ALL_PORTAL_SENDERS_QUERY', () => {
    assert.ok(ALL_PORTAL_SENDERS_QUERY.includes('linkedin.com'));
    assert.ok(ALL_PORTAL_SENDERS_QUERY.includes('naukri.com'));
    assert.ok(ALL_PORTAL_SENDERS_QUERY.includes('foundit.in'));
    assert.ok(ALL_PORTAL_SENDERS_QUERY.includes('indeed.co.uk'));
    assert.ok(ALL_PORTAL_SENDERS_QUERY.includes('indeed.de'));
  });
});

describe('Multiple resumes per region group', () => {
  const indiaArch = makeResume({
    id: 'u1_IND_ARCH',
    region: 'IND_ARCH',
    label: 'India — Applied AI Architect',
    regionGroup: 'India',
    roleTrack: 'Applied AI Architect',
    sourceType: 'pdf_extracted',
  });
  const indiaFde = makeResume({
    id: 'u1_IND_FDE',
    region: 'IND_FDE',
    label: 'India — Senior FDE',
    regionGroup: 'India',
    roleTrack: 'Senior FDE',
    sourceType: 'markdown',
  });
  const indiaHead = makeResume({
    id: 'u1_IND_HEAD',
    region: 'IND_HEAD',
    label: 'India — Engineering AI Head',
    regionGroup: 'India',
    roleTrack: 'Engineering AI Head',
    sourceType: 'pdf_extracted',
  });
  const indiaBlank = makeResume({
    id: 'u1_IND_DRAFT',
    region: 'IND_DRAFT',
    regionGroup: 'India',
    roleTrack: 'Draft Track',
    sourceType: 'seed',
    markdownContent: '',
  });
  const germanyArch = makeResume({
    id: 'u1_GER',
    region: 'GER',
    label: 'Germany Architect',
    regionGroup: 'Germany / EU',
    roleTrack: 'Principal AI Architect',
    sourceType: 'pdf_extracted',
  });

  it('resolves regionGroup and roleTrack with clean legacy fallbacks', () => {
    assert.equal(getResumeRegionGroup(indiaArch), 'India');
    assert.equal(getResumeRoleTrack(indiaFde), 'Senior FDE');
    assert.equal(getResumeRegionGroup(makeResume({ region: 'GER', regionGroup: undefined })), 'Germany / EU');
    assert.equal(getResumeRegionGroup(makeResume({ region: 'IND', regionGroup: undefined })), 'India');
    assert.equal(getResumeRegionGroup(makeResume({ region: 'P1', regionGroup: undefined })), 'Region 1');
    assert.equal(getResumeRegionGroup(makeResume({ region: 'P2', regionGroup: undefined })), 'Region 2');
  });

  it('groups multiple role tracks cleanly under the same region', () => {
    const groups = getResumesGroupedByRegion([indiaArch, germanyArch, indiaFde, indiaHead]);
    assert.equal(groups.length, 2);
    assert.equal(groups[0].group, 'India');
    assert.deepEqual(
      groups[0].resumes.map((r) => r.region),
      ['IND_ARCH', 'IND_FDE', 'IND_HEAD']
    );
    assert.equal(groups[1].group, 'Germany / EU');
    assert.deepEqual(
      groups[1].resumes.map((r) => r.region),
      ['GER']
    );
  });

  it('finds only real non-empty sibling resumes in the same region group with anchor first', () => {
    const siblings = findSiblingResumesInRegion(
      [indiaArch, indiaFde, indiaHead, indiaBlank, germanyArch],
      'IND_FDE'
    );
    assert.deepEqual(
      siblings.map((r) => r.region),
      ['IND_FDE', 'IND_ARCH', 'IND_HEAD']
    );
  });

  it('routes jobs via regionGroup tokens even when routingKeywords are empty', () => {
    const detected = detectTargetRegion(
      'Bengaluru, India',
      'Naukri',
      'https://www.naukri.com/job/123',
      '',
      [
        { region: germanyArch.region, regionGroup: germanyArch.regionGroup, label: germanyArch.label },
        { region: indiaArch.region, regionGroup: indiaArch.regionGroup, label: indiaArch.label },
      ]
    );
    assert.equal(detected, 'IND_ARCH');
  });

  it('preserves regionGroup and roleTrack inside ensureBothRegionsPresent', () => {
    const normalized = ensureBothRegionsPresent([indiaArch, indiaFde, germanyArch], 'u1', []);
    const found = normalized.find((r) => r.region === 'IND_FDE');
    assert.equal(found?.regionGroup, 'India');
    assert.equal(found?.roleTrack, 'Senior FDE');
  });
});
