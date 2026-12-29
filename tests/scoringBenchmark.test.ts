import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MUST_HAVE_GAP_CAP,
  assessJdConfidence,
  computeAtsCoverage,
  computeDeterministicEvaluation,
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
    `Earlier Career Milestone ${i + 1}: Built internal analytics services and CI/CD automation pipelines supporting enterprise releases.`
).join('\n');

const APPLIED_AI_RESUME = `
Senior Applied AI Architect | Bengaluru, India | Authorized to work in India
Summary: 12 years building production ML and distributed systems in Python and Kubernetes.
${DEEP_LATE_RESUME_PADDING}
Core Production Experience (Late Section > 2,200 chars):
- Architected production RAG pipelines in Python, PyTorch, and FastAPI serving 4M queries per day on Kubernetes.
- Reduced GPU inference latency by 42% and cloud inference cost by 31% across AWS clusters.
- Led architecture reviews and mentored a team of 8 senior engineers on hallucination evaluation harnesses.
- Deployed infrastructure with Terraform across multi-region cloud environments.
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

describe('verifyResumeQuote (Verbatim Full-Resume Verification)', () => {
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
        resume_quote: 'Designed Rust microservices at 100k RPS', // fabricated!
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

describe('assessJdConfidence & Insufficient Evidence Guardrail', () => {
  it('flags short email snippets as snippet_only', () => {
    assert.equal(assessJdConfidence('Staff AI Architect at Acme Corp - Bengaluru. Apply now.', false), 'snippet_only');
    assert.equal(assessJdConfidence('Highlights: Python, LLM, Kubernetes, AWS. From job alert.', false), 'snippet_only');
  });

  it('classifies full enriched JD as full_jd', () => {
    assert.equal(assessJdConfidence(SAMPLE_FULL_JD, true), 'full_jd');
  });

  it('returns -1 and Insufficient Evidence for snippet-only JDs', () => {
    const res = computeDeterministicEvaluation({
      rawJd: 'Senior AI Architect at Acme. Highlights: Python, AI.',
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: false,
      classifiedItems: [
        {
          requirement: 'Python',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Python',
          notes: 'ok',
        },
        {
          requirement: 'Kubernetes',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Kubernetes',
          notes: 'ok',
        },
        {
          requirement: 'AWS',
          priority: 'nice',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'AWS',
          notes: 'ok',
        },
      ],
    });
    assert.equal(res.score, -1);
    assert.equal(res.verdict, 'Insufficient Evidence');
    assert.equal(verdictForScore(-1), 'Insufficient Evidence');
    assert.equal(getScoreTone(-1, 'Insufficient Evidence'), 'neutral');
    assert.equal(
      deriveApplicationDecision({ score: -1, verdict: 'Insufficient Evidence' }),
      null
    );
    const details = buildVerdictDetails({
      score: -1,
      verdict: 'Insufficient Evidence',
      oneLineSummary: 'Too short.',
    });
    assert.equal(details.decision, null);
  });

  it('returns -1 and Insufficient Evidence when fewer than 3 requirements extracted', () => {
    const res = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: APPLIED_AI_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'Python',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Python',
          notes: 'ok',
        },
        {
          requirement: 'Kubernetes',
          priority: 'must',
          category: 'skills',
          status: 'Strong Match',
          resume_quote: 'Kubernetes',
          notes: 'ok',
        },
      ],
    });
    assert.equal(res.score, -1);
    assert.equal(res.verdict, 'Insufficient Evidence');
  });
});

describe('Weighted Scoring Formula, Caps, Breakdown & Eligibility Gates', () => {
  it('computes exact weighted ratio (must = 3, nice = 1) and category breakdown', () => {
    // must(3) skills Strong -> 3/3
    // must(3) domain Partial -> 1.5/3
    // must(3) seniority Strong -> 3/3
    // nice(1) skills Gap -> 0/1
    // Total weight = 10, earned = 7.5 => ratio 0.75 => 1 + 9*0.75 = 7.75 => 7.8 Stretch
    // skills breakdown: (3 + 0) / (3 + 1) = 0.75 => 7.8
    // domain breakdown: 1.5 / 3 = 0.5 => 5.5
    // seniority breakdown: 3 / 3 = 1.0 => 10.0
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

  it('caps score at 5.9 when any eligibility gate fails (even with 100% skill match)', () => {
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
        workPermit: { status: 'pass', reason: 'Authorized' },
        location: { status: 'pass', reason: 'Match' },
        language: { status: 'fail', reason: 'Requires fluent German C1' },
      },
    });
    assert.equal(res.score, 5.9);
    assert.equal(res.verdict, 'Pivot Required');
    assert.ok(res.calibrationNote.includes('language'));
  });

  it('computes accurate ATS keyword coverage against the full resume text', () => {
    const ats = computeAtsCoverage(SAMPLE_FULL_JD, APPLIED_AI_RESUME);
    assert.ok(ats.totalCount > 5);
    assert.ok(ats.percentage > 0 && ats.percentage <= 100);
    assert.ok(ats.matchedKeywords.includes('python'));
    assert.ok(ats.matchedKeywords.includes('kubernetes'));
    assert.ok(ats.missingKeywords.includes('agentic'));
    assert.ok(ats.missingKeywords.includes('throughput'));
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
        {
          requirement: 'RAG pipelines in Python, PyTorch, FastAPI',
          priority: 'must',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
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
        {
          requirement: 'Terraform infrastructure',
          priority: 'nice',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
      ],
    });

    const fde = computeDeterministicEvaluation({
      rawJd: SAMPLE_FULL_JD,
      fullResumeText: FDE_RESUME,
      jdEnriched: true,
      classifiedItems: [
        {
          requirement: 'RAG pipelines in Python, PyTorch, FastAPI',
          priority: 'must',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
        {
          requirement: 'Kubernetes & AWS GPU inference',
          priority: 'must',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
        {
          requirement: '10+ years engineering experience',
          priority: 'must',
          category: 'seniority',
          status: 'Partial',
          resume_quote: '9 years shipping customer-facing integrations',
          notes: 'Slightly under 10+',
        },
        {
          requirement: 'Terraform infrastructure',
          priority: 'nice',
          category: 'skills',
          status: 'Gap',
          resume_quote: '',
          notes: '[NEED INPUT]',
        },
      ],
    });

    assert.equal(architect.score, 10.0);
    assert.equal(architect.verdict, 'Strong Fit');
    assert.ok(engHead.score <= MUST_HAVE_GAP_CAP);
    assert.ok(architect.score > engHead.score, 'Applied AI Architect should beat Engineering Head');
    assert.ok(engHead.score > fde.score, 'Engineering Head should beat Senior FDE');
    assert.equal(fde.verdict, 'Skip');
  });
});
