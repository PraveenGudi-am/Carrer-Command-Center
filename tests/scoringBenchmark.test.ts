import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MUST_HAVE_GAP_CAP,
  assessJdConfidence,
  computeAtsCoverage,
  computeDeterministicEvaluation,
  computeJdContentHash,
  containsWholePhrase,
  isQuoteRelevantToRequirement,
  normalizeForQuoteMatch,
  verifyResumeQuote,
  type ClassifiedRequirementInput,
} from '../src/lib/deterministicScoring.ts';
import { getScoreTone, verdictForScore } from '../src/lib/evaluationLogic.ts';
import { buildVerdictDetails, deriveApplicationDecision } from '../src/lib/verdictDetails.ts';

const SAMPLE_FULL_JD = `
Staff Applied AI Architect — Bangalore, India (Hybrid)
We are looking for a Staff Applied AI Architect to lead production LLM and agentic systems across our enterprise platform.

Responsibilities:
- Design and deploy scalable retrieval-augmented generation (RAG) pipelines using Python, PyTorch, and FastAPI.
- Lead technical architecture reviews with cross-functional product and engineering teams.
- Drive latency and cost optimization for GPU-backed inference on Kubernetes and AWS.
- Mentor senior engineers and establish evaluation benchmarks for hallucination reduction.

Requirements:
- 10+ years of software or ML engineering experience with 4+ years building production AI systems.
- Deep hands-on expertise in Python, PyTorch, RAG pipelines, and distributed systems on Kubernetes.
- Proven track record delivering measurable production impact (latency, throughput, or cost reduction).
- Bachelor's or Master's degree in Computer Science or related field.
- Experience with AWS and Terraform is preferred.
- Familiarity with Rust is a nice to have.
`.trim();

const DEEP_LATE_RESUME_PADDING = Array.from(
  { length: 18 },
  (_, i) =>
    `Earlier Career Milestone ${i + 1}: Built internal analytics services and CI/CD automation pipelines supporting enterprise releases for the team.`
).join('\n');

const APPLIED_AI_RESUME = `
Senior Applied AI Architect | Bengaluru, India | Authorized to work in India
Summary: 12 years building production ML and distributed systems in Python, JavaScript, C++, SQL, and Kubernetes.
${DEEP_LATE_RESUME_PADDING}
Core Production Experience (Late Section > 2,200 chars):
- Architected production RAG pipelines in Python, PyTorch, and FastAPI serving 4M queries per day on Kubernetes.
- Reduced GPU inference latency by 42% and cloud inference cost by 31% across AWS clusters.
- Led architecture reviews and mentored a team of 8 senior engineers on hallucination evaluation harnesses.
- Deployed infrastructure with Terraform across multi-region cloud environments.
Languages:
- English (Fluent), German (C1 Professional Working Proficiency)
`.trim();

const FDE_RESUME = `
Senior Forward Deployed Engineer | Bengaluru, India | Authorized to work in India
Summary: 9 years shipping customer-facing integrations and data pipelines in TypeScript and SQL.
Experience:
- Embedded with enterprise customers to deploy REST integrations and dashboards.
- Owned quarterly QBR demos, onboarding playbooks, and API troubleshooting.
- Used Python scripts for ETL validation and customer migrations.
`.trim();

const ENG_HEAD_RESUME = `
Head of AI Engineering | Bengaluru, India | Authorized to work in India
Summary: 15 years scaling engineering organizations of 40+ engineers across cloud platforms.
Experience:
- Led org hiring, engineering roadmap, budgeting, and executive stakeholder alignment.
- Oversaw ML platform reliability and SRE SLAs on AWS and Kubernetes.
- Partnered with VP Product to deliver enterprise AI roadmap initiatives.
`.trim();

describe('Fix #1: Quote Relevance Verification (Blocks Generic Filler Attacks)', () => {
  it('rejects "for the team" as proof for Rust expert, Kubernetes lead, and 10 years Java', () => {
    assert.equal(verifyResumeQuote('for the team', APPLIED_AI_RESUME), true, 'Phrase exists verbatim in resume');
    assert.equal(
      isQuoteRelevantToRequirement({ requirement: 'Rust expert', quote: 'for the team', category: 'skills' }),
      false
    );
    assert.equal(
      isQuoteRelevantToRequirement({ requirement: 'Kubernetes lead', quote: 'for the team', category: 'skills' }),
      false
    );
    assert.equal(
      isQuoteRelevantToRequirement({ requirement: '10 years Java', quote: 'for the team', category: 'seniority' }),
      false
    );

    const res = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'Rust expert',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'for the team',
          notes: 'Sneaky filler',
        },
        {
          requirement: 'Kubernetes lead',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'for the team',
          notes: 'Sneaky filler',
        },
        {
          requirement: '10 years Java',
          priority: 'must',
          category: 'seniority',
          status: 'Strong Match',
          resume_quote: 'for the team',
          notes: 'Sneaky filler',
        },
      ],
    });
    assert.equal(res.score, 1.0, 'Must score 1.0 instead of 10.0!');
    assert.equal(res.verdict, 'Skip');
    assert.equal(res.irrelevantQuotesCount, 3);
    assert.equal(res.verifiedQuotesCount, 0);
  });

  it('accepts true synonyms (e.g. k8s for Kubernetes) and Stage-A matchTerms', () => {
    assert.equal(
      isQuoteRelevantToRequirement({
        requirement: 'Kubernetes cluster administration',
        quote: 'Managed production EKS and k8s workloads',
        category: 'skills',
      }),
      true
    );
    assert.equal(
      isQuoteRelevantToRequirement({
        requirement: 'Cloud data warehouse',
        quote: 'Built analytics pipelines on Snowflake',
        category: 'skills',
        matchTerms: ['snowflake', 'bigquery', 'redshift'],
      }),
      true
    );
  });
});

describe('Fix #2 & #3: Short Technical Skills & Strict Whole-Word Boundaries', () => {
  it('accepts short known skills "C++", "SQL", "AWS", and "Go" as whole tokens', () => {
    const resume = 'Core Skills: C++, SQL, AWS, Go, and C#. Deployed low-latency services.';
    assert.equal(verifyResumeQuote('C++', resume), true);
    assert.equal(verifyResumeQuote('SQL', resume), true);
    assert.equal(verifyResumeQuote('AWS', resume), true);
    assert.equal(verifyResumeQuote('Go', resume), true);
    assert.equal(verifyResumeQuote('C#', resume), true);
    assert.equal(verifyResumeQuote('in', resume), false, 'Generic short non-skill rejected');
  });

  it('NEVER matches "Java" against "JavaScript", "SQL" against "NoSQL", or "Go" against "Google"', () => {
    const jsOnly = 'Built web apps with JavaScript, NoSQL databases, and Google Cloud.';
    assert.equal(verifyResumeQuote('Java', jsOnly), false);
    assert.equal(verifyResumeQuote('SQL', jsOnly), false);
    assert.equal(verifyResumeQuote('Go', jsOnly), false);
    assert.equal(verifyResumeQuote('JavaScript', jsOnly), true);
    assert.equal(containsWholePhrase(normalizeForQuoteMatch(jsOnly), 'java'), false);
    assert.equal(containsWholePhrase(normalizeForQuoteMatch(jsOnly), 'javascript'), true);
    assert.equal(containsWholePhrase(normalizeForQuoteMatch('Proficient in C++, SQL.'), 'c++'), true);
  });
});

describe('Fix #4 & #5: Full-Resume Eligibility Quotes & "Not eligible" Verdict', () => {
  it('verifies language quote from bottom Languages section of full resume', () => {
    const res = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'Python and PyTorch',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Python, PyTorch, and FastAPI',
          notes: 'ok',
        },
        {
          requirement: 'Kubernetes',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'serving 4M queries per day on Kubernetes',
          notes: 'ok',
        },
        {
          requirement: 'AWS cost optimization',
          priority: 'must',
          category: 'impact',
          status: 'Strong Match',
          resume_quote: 'Reduced GPU inference latency by 42% and cloud inference cost by 31% across AWS clusters',
          notes: 'ok',
        },
      ],
      eligibilityGates: {
        workPermit: { status: 'pass', reason: 'Authorized in India', quote: 'Authorized to work in India' },
        location: { status: 'pass', reason: 'Bengaluru match', quote: 'Bengaluru, India' },
        language: { status: 'pass', reason: 'German C1 listed at bottom', quote: 'German (C1 Professional Working Proficiency)' },
      },
    });
    assert.equal(res.eligibilityGates.language.quoteVerified, true);
    assert.equal(res.eligibilityGates.workPermit.quoteVerified, true);
    assert.equal(res.score, 10.0);
    assert.equal(res.verdict, 'Strong Fit');
  });

  it('returns "Not eligible" verdict (NOT "Pivot Required") and Skip decision on failed work permit', () => {
    const res = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'Python and PyTorch',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Python, PyTorch, and FastAPI',
          notes: 'ok',
        },
        {
          requirement: 'Kubernetes',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'serving 4M queries per day on Kubernetes',
          notes: 'ok',
        },
        {
          requirement: 'AWS cost optimization',
          priority: 'must',
          category: 'impact',
          status: 'Strong Match',
          resume_quote: 'Reduced GPU inference latency by 42% and cloud inference cost by 31% across AWS clusters',
          notes: 'ok',
        },
      ],
      eligibilityGates: {
        workPermit: { status: 'fail', reason: 'No visa sponsorship available', quote: 'Authorized to work in India' },
        location: { status: 'pass', reason: 'Match' },
        language: { status: 'pass', reason: 'English fluent' },
      },
    });
    assert.equal(res.score, 5.9);
    assert.equal(res.verdict, 'Not eligible');
    assert.equal(getScoreTone(5.9, 'Not eligible'), 'negative');
    assert.equal(deriveApplicationDecision({ score: 5.9, verdict: 'Not eligible' }), 'Skip');
    const details = buildVerdictDetails({ score: 5.9, verdict: 'Not eligible', oneLineSummary: 'Permit blocker.' });
    assert.equal(details.decision, 'Skip');
    assert.ok(details.worthIt.toLowerCase().includes('not eligible'));
  });
});

describe('Fix #6: Long Repeated Marketing Teasers Rejected as snippet_only', () => {
  it('flags >900-char repeated marketing filler as snippet_only (NOT full_jd)', () => {
    const teaser =
      'Join our exciting, fast-growing, world-class innovative company today and make a huge impact with amazing colleagues! Apply now on LinkedIn! '.repeat(
        10
      );
    assert.ok(teaser.length > 900);
    assert.equal(assessJdConfidence(teaser, true), 'snippet_only');
    assert.equal(assessJdConfidence(teaser, false), 'snippet_only');
  });

  it('flags non-repetitive >900-char PR fluff without any real requirements as snippet_only', () => {
    const fluff = Array.from(
      { length: 12 },
      (_, i) =>
        `Paragraph ${i + 1}: Our enterprise division celebrates innovation, inclusion, sustainability awards, global culture, flexible picnics, wellness stipends, coffee bars, and collaborative townhalls across sunny offices.`
    ).join('\n');
    assert.ok(fluff.length > 900);
    assert.equal(assessJdConfidence(fluff, false), 'snippet_only');
  });

  it('classifies genuine structured JD as full_jd and produces stable JD hash for requirement caching', () => {
    assert.equal(assessJdConfidence(SAMPLE_FULL_JD, true), 'full_jd');
    const h1 = computeJdContentHash(SAMPLE_FULL_JD);
    const h2 = computeJdContentHash(`  ${SAMPLE_FULL_JD.replace(/\n+/g, '  ')}  `);
    const h3 = computeJdContentHash(`${SAMPLE_FULL_JD}\nExtra requirement: GraphQL`);
    assert.equal(h1, h2, 'Whitespace-normalized hash must match for caching');
    assert.notEqual(h1, h3, 'Changed JD content must invalidate cache hash');
  });
});

describe('verifyResumeQuote (Full-Resume Verbatim Verification)', () => {
  it('accepts exact verbatim quote even deep past char 2,200', () => {
    assert.ok(APPLIED_AI_RESUME.length > 2200, 'Fixture should exceed legacy 2,200-char cutoff');
    const ok = verifyResumeQuote(
      'Architected production RAG pipelines in Python, PyTorch, and FastAPI serving 4M queries per day on Kubernetes.',
      APPLIED_AI_RESUME
    );
    assert.equal(ok, true);
  });

  it('handles whitespace and ellipsis-segmented verbatim quotes', () => {
    const ok = verifyResumeQuote(
      'Reduced GPU inference latency by 42% ... across AWS clusters',
      APPLIED_AI_RESUME
    );
    assert.equal(ok, true);
  });

  it('rejects fabricated quotes, empty strings, and [NEED INPUT] markers', () => {
    assert.equal(verifyResumeQuote('', APPLIED_AI_RESUME), false);
    assert.equal(verifyResumeQuote('[NEED INPUT]', APPLIED_AI_RESUME), false);
    assert.equal(verifyResumeQuote('N/A', APPLIED_AI_RESUME), false);
    assert.equal(
      verifyResumeQuote(
        'Built production Rust compiler plugins for zero-latency WebAssembly runtimes.',
        APPLIED_AI_RESUME
      ),
      false
    );
  });

  it('downgrades unverified Strong Match claim to Gap in deterministic scorer', () => {
    const classified: ClassifiedRequirementInput[] = [
      {
        requirement: 'Python and PyTorch RAG pipelines',
        priority: 'must',
        category: 'skills',
        status: 'Strong Match',
        resume_quote: 'Architected production RAG pipelines in Python, PyTorch, and FastAPI',
        notes: 'Exact match',
      },
      {
        requirement: '10+ years experience',
        priority: 'must',
        category: 'seniority',
        status: 'Strong Match',
        resume_quote: '12 years building production ML and distributed systems',
        notes: 'Exact match',
      },
      {
        requirement: 'Production Rust systems',
        priority: 'must',
        category: 'skills',
        status: 'Strong Match',
        resume_quote: 'Designed Rust microservices at 100k RPS',
        notes: 'Claimed match',
      },
    ];
    const result = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: classified,
    });
    assert.equal(result.unverifiedQuotesCount, 1);
    assert.equal(result.verifiedQuotesCount, 2);
    assert.equal(result.evidenceMatrix[2].status, 'Gap');
    assert.equal(result.evidenceMatrix[2].quoteVerified, false);
    assert.ok(result.score <= MUST_HAVE_GAP_CAP);
    assert.equal(result.verdict, 'Pivot Required');
  });
});

describe('Weighted Scoring Formula, Breakdown & ATS Coverage', () => {
  it('returns -1 and Insufficient Evidence for snippet-only JDs and < 3 requirements', () => {
    const snippetRes = computeDeterministicEvaluation({
      rawJd: 'Senior AI Architect at Acme. Highlights: Python, AI.',
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: false,
      classifiedItems: [
        { requirement: 'Python', priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Python', notes: 'ok' },
        { requirement: 'Kubernetes', priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Kubernetes', notes: 'ok' },
        { requirement: 'AWS', priority: 'nice', category: 'skills', status: 'Strong Match', resume_quote: 'AWS', notes: 'ok' },
      ],
    });
    assert.equal(snippetRes.score, -1);
    assert.equal(snippetRes.verdict, 'Insufficient Evidence');
    assert.equal(verdictForScore(-1), 'Insufficient Evidence');
    assert.equal(getScoreTone(-1, 'Insufficient Evidence'), 'neutral');
    assert.equal(deriveApplicationDecision({ score: -1, verdict: 'Insufficient Evidence' }), null);

    const shortReqsRes = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        { requirement: 'Python', priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Python', notes: 'ok' },
        { requirement: 'Kubernetes', priority: 'must', category: 'skills', status: 'Strong Match', resume_quote: 'Kubernetes', notes: 'ok' },
      ],
    });
    assert.equal(shortReqsRes.score, -1);
    assert.equal(shortReqsRes.verdict, 'Insufficient Evidence');
  });

  it('computes exact weighted ratio (must = 3, nice = 1) and category breakdown', () => {
    const res = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'Python and PyTorch RAG pipelines',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Architected production RAG pipelines in Python, PyTorch, and FastAPI',
          notes: 'ok',
        },
        {
          requirement: 'Enterprise AI platform domain',
          priority: 'must',
          category: 'domain',
          status: 'Partial',
          resume_quote: 'supporting enterprise releases',
          notes: 'partial',
        },
        {
          requirement: '10+ years experience',
          priority: 'must',
          category: 'seniority',
          status: 'Strong Match',
          resume_quote: '12 years building production ML and distributed systems',
          notes: 'ok',
        },
        {
          requirement: 'Rust familiarity',
          priority: 'nice',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
      ],
      eligibilityGates: {
        workPermit: { status: 'pass', reason: 'Authorized in India' },
        location: { status: 'pass', reason: 'Bengaluru match' },
        language: { status: 'pass', reason: 'English' },
      },
    });
    assert.equal(res.score, 7.8);
    assert.equal(res.verdict, 'Stretch');
    assert.equal(res.scoreBreakdown.skills, 7.8);
    assert.equal(res.scoreBreakdown.domain, 5.5);
    assert.equal(res.scoreBreakdown.seniority, 10.0);
    assert.equal(res.scoreBreakdown.recency, null);
  });

  it('computes JD-backed wording coverage against the full resume, not unrelated posting words', () => {
    const ats = computeAtsCoverage(SAMPLE_FULL_JD, APPLIED_AI_RESUME, [
      { requirement: 'Python', category: 'skills', priority: 'must', matchTerms: ['Python'] },
      { requirement: 'Kubernetes', category: 'skills', priority: 'must', matchTerms: ['Kubernetes', 'K8s'] },
      { requirement: 'Agentic systems', category: 'skills', priority: 'must', matchTerms: ['agentic'] },
      { requirement: 'Throughput', category: 'impact', priority: 'nice', matchTerms: ['throughput'] },
      { requirement: 'Terraform', category: 'skills', priority: 'nice', matchTerms: ['Terraform'] },
    ]);
    assert.equal(ats.totalCount, 5);
    assert.equal(ats.percentage, 60);
    assert.deepEqual(ats.matchedKeywords, ['python', 'kubernetes', 'terraform']);
    assert.deepEqual(ats.missingKeywords, ['agentic', 'throughput']);
  });
});

describe('Hand-Scored Multi-Resume Benchmark (India Region: 3 Role Tracks)', () => {
  it('ranks Applied AI Architect > Engineering AI Head > Senior FDE apples-to-apples using identical requirements', () => {
    const architect = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'RAG pipelines in Python, PyTorch, FastAPI',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Architected production RAG pipelines in Python, PyTorch, and FastAPI',
          notes: 'Direct match past char 2200',
        },
        {
          requirement: 'Kubernetes & AWS GPU inference',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Reduced GPU inference latency by 42% and cloud inference cost by 31% across AWS clusters',
          notes: 'Direct impact',
        },
        {
          requirement: '10+ years engineering experience',
          priority: 'must',
          category: 'seniority',
          status: 'Strong Match',
          resume_quote: '12 years building production ML and distributed systems',
          notes: 'Exceeds bar',
        },
        {
          requirement: 'Terraform infrastructure',
          priority: 'nice',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Deployed infrastructure with Terraform',
          notes: 'Matched',
        },
      ],
    });

    const engHead = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: ENG_HEAD_RESUME,
      jdEnriched: true,
      classifiedItems: [
        { requirement: 'RAG pipelines in Python, PyTorch, FastAPI', priority: 'must', category: 'skills', status: 'Gap', resume_quote: '', notes: '[NEED INPUT]' },
        {
          requirement: 'Kubernetes & AWS GPU inference',
          priority: 'must',
          category: 'skills',
          status: 'Partial',
          resume_quote: 'Oversaw ML platform reliability and SRE SLAs on AWS and Kubernetes',
          notes: 'Management oversight only',
        },
        {
          requirement: '10+ years engineering experience',
          priority: 'must',
          category: 'seniority',
          status: 'Strong Match',
          resume_quote: '15 years scaling engineering organizations of 40+ engineers',
          notes: 'Strong seniority',
        },
        { requirement: 'Terraform infrastructure', priority: 'nice', category: 'skills', status: 'Gap', resume_quote: '', notes: '[NEED INPUT]' },
      ],
    });

    const fde = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: FDE_RESUME,
      jdEnriched: true,
      classifiedItems: [
        { requirement: 'RAG pipelines in Python, PyTorch, FastAPI', priority: 'must', category: 'skills', status: 'Gap', resume_quote: '', notes: '[NEED INPUT]' },
        { requirement: 'Kubernetes & AWS GPU inference', priority: 'must', category: 'skills', status: 'Gap', resume_quote: '', notes: '[NEED INPUT]' },
        {
          requirement: '10+ years engineering experience',
          priority: 'must',
          category: 'seniority',
          status: 'Partial',
          resume_quote: '9 years shipping customer-facing integrations',
          notes: 'Slightly under 10+',
        },
        { requirement: 'Terraform infrastructure', priority: 'nice', category: 'skills', status: 'Gap', resume_quote: '', notes: '[NEED INPUT]' },
      ],
    });

    assert.equal(architect.score, 10.0);
    assert.equal(architect.verdict, 'Strong Fit');
    assert.ok(engHead.score <= MUST_HAVE_GAP_CAP);
    assert.ok(architect.score > engHead.score);
    assert.ok(engHead.score > fde.score);
    assert.equal(fde.verdict, 'Skip');
  });
});
