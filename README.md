# Career Command Center

An AI-assisted career management workspace for ingesting job opportunities, maintaining multiple resume profiles, comparing job fit, tracking applications and preparing targeted application materials. The current repository slug retains its historical spelling, Carrer-Command-Center.

The central design principle is **let models classify evidence; let code calculate and validate the score**. AI-generated guidance is a decision-support aid, not a hiring decision, guarantee or substitute for human review.

**Project status:** advanced MVP with executable unit tests. Firebase rules, external provider integrations, operational security and production deployment still require integration validation.

## Features

| Capability | Description |
| --- | --- |
| Job ingestion | Paste alert emails, scan Gmail with authorised access, or accept authenticated webhooks; deduplicate listings and enrich job descriptions where supported |
| Resume workspaces | Multiple resume profiles and region/role tracks with canonical IDs and data isolation |
| Evidence-based evaluation | Extract job requirements, match against resume evidence, verify relevant quotations and compute weighted fit scores |
| Model council | Quota-aware configured provider fallback and optional independent judge review |
| Eligibility and confidence | Identify insufficient job descriptions and unresolved or failed location, language and work-authorization gates |
| Application pipeline | Track saved opportunities, evaluation verdicts and application decisions |
| Tailoring and preparation | Generate grounded resume variants and interview preparation materials for human review |

## Technical architecture

```mermaid
flowchart LR
    U["Candidate / Admin"] --> UI["React + TypeScript workspace"]
    UI <-->|Sign-in and token| AUTH["Firebase Authentication"]
    UI -->|Authenticated API requests| API["Express API<br/>server.ts"]
    API --> GUARD["Token verification, roles<br/>and rate limits"]
    GUARD --> ING["Ingestion and JD enrichment"]
    GUARD --> EV["Evaluation orchestration"]
    GUARD --> GEN["Resume tailoring and interview prep"]
    ING --> GMAIL["Gmail / supported job sources"]
    ING --> Q[("Local webhook queue")]
    EV --> MC["Model council<br/>Configured provider fallback"]
    GEN --> MC
    MC <--> LLM["Gemini / NVIDIA / Groq / xAI"]
    EV --> SCORE["Deterministic scoring<br/>Quote checks and eligibility"]
    SCORE --> API
    API -->|Evaluations and materials| UI
    UI --> STORE["Firestore SDK and store"]
    STORE --> RULES["Firestore security rules"]
    RULES --> DATA[("Firestore workspace data")]
```

See [technical architecture](docs/architecture.md) for runtime boundaries, data ownership and the evaluation flow.

## Evaluation methodology

The active deterministic engine in [src/lib/deterministicScoring.ts](src/lib/deterministicScoring.ts) computes a 1–10 score from verified requirement matches. Must-have requirements receive weight 3, nice-to-have weight 1; strong, partial and gap matches contribute 1, 0.5 and 0 respectively.

```text
score = round(1 + 9 × weighted_match_ratio, 1)
```

The implementation applies additional correctness rules: must-have gaps cap the score, failed eligibility gates can yield **Not eligible**, and insufficient evidence (including snippet-only descriptions or fewer than three requirements) remains unscored rather than producing a misleading score. Optional model judging does not replace code-based validation. Review [the evaluator](src/lib/deterministicScoring.ts), [evaluation tests](tests/scoringBenchmark.test.ts) and related design specifications together; older specs may describe an earlier evaluation version.

## Getting started

### Prerequisites

- A recent Node.js LTS runtime compatible with Vite and the project's dependencies (use Node.js 24 LTS for the current TypeScript-based commands).
- npm or Bun (Bun lockfile is included).
- A Firebase development project, authorised sign-in configuration, and appropriate development Firestore rules.
- A configured Gemini API key for Gemini-specific endpoints. Additional providers are optional; quota, model access and network availability vary by provider.

```bash
git clone https://github.com/PraveenGudi-am/Carrer-Command-Center.git
cd Carrer-Command-Center
npm install
```

Copy .env.example to .env and supply your own development configuration and secrets. Never commit the .env file or API keys. Review firebase-applet-config.json against the intended Firebase project and Firestore database.

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). The Express development process serves the UI using Vite middleware. The health endpoint is /api/health; authenticated routes require a valid Firebase identity and the applicable role.

### Environment variables

| Setting | Purpose |
| --- | --- |
| GEMINI_API_KEY | Server-side Gemini access, including provider-specific ingestion/generation |
| NVIDIA_API_KEY, GROQ_API_KEY, XAI_API_KEY | Optional OpenAI-compatible evaluation providers |
| INGEST_WEBHOOK_SECRET | Shared webhook intake secret |
| OWNER_EMAIL_ALLOWLIST | Optional verified-user access restriction; configure explicitly for private deployments |
| ADMIN_EMAILS | Configured backend admin email list |
| ALLOWED_USER_EMAILS | Additional standard-user emails |
| APP_URL | Deployment context setting in the example environment |

See [.env.example](.env.example) and [model council specification](docs/MODEL_COUNCIL_SPEC.md). Provider credentials are resolved on the server. An empty owner allowlist intentionally permits verified users; configure a restricted deployment before using sensitive data. Firestore rules must independently protect all user-owned documents.

## Build and verification

```bash
npm run test
npm run lint
npm run build
```

These commands run Node unit tests through tsx, TypeScript checking, and Vite's production build, respectively.

For a reviewed production build, set NODE_ENV=production in the server environment and run:

```bash
npm start
```

The Express server then serves the built dist/ assets alongside API routes. The current startup listens on port 3000. Validate routing, Firebase project settings, secret provisioning, provider responses, privacy controls and Firestore rules before deployment.

The repository's unit tests cover deterministic scoring, model routing, resume guards, security helpers, evaluation/decision logic and verdict details. [firestore.rules.test.ts](firestore.rules.test.ts) lists security scenarios rather than executable emulator assertions; an actual emulator suite and end-to-end integration checks are release requirements.

## Repository layout

| Path | Responsibility |
| --- | --- |
| [src/App.tsx](src/App.tsx) | Workspace state and application workflow |
| [src/components/](src/components/) | Dashboard, ingestion, resume management, pipeline and settings views |
| [src/lib/deterministicScoring.ts](src/lib/deterministicScoring.ts) | Requirement weights, evidence verification, confidence, eligibility and score |
| [src/lib/modelCouncil.ts](src/lib/modelCouncil.ts) | Provider routing and judge candidate selection |
| [src/lib/resumeGuards.ts](src/lib/resumeGuards.ts) | Resume profile, region and grounding checks |
| [src/lib/securityGuards.ts](src/lib/securityGuards.ts) | Firebase token verification, email policy and rate limiting helpers |
| [src/lib/firestoreStore.ts](src/lib/firestoreStore.ts) | Client-side workspace data persistence |
| [server.ts](server.ts) | Express backend, ingestion, model orchestration and generation |
| [firestore.rules](firestore.rules) | User ownership and data validation rules |
| [tests/](tests/) | Executable unit and regression tests |
| [docs/](docs/) | Feature, architecture and engineering specifications |

## Engineering documentation

- [Technical architecture](docs/architecture.md)
- [Evaluation specification](docs/EVALUATION_SPEC.md)
- [Model council specification](docs/MODEL_COUNCIL_SPEC.md)
- [Recommendation specification](docs/RECOMMENDATION_SPEC.md)
- [Resume persistence specification](docs/RESUME_PERSISTENCE_SPEC.md)
- [Spec-driven and test-driven workflow](docs/SDD_TDD_WORKFLOW.md)
- [Security specification](security_spec.md)

## Data protection and release checklist

- [ ] Configure explicit allowed access and verify Firebase rules in an isolated emulator/project.
- [ ] Review Gmail read permission, consent, data retention and provider data processing; minimise sensitive inputs sent to AI services.
- [ ] Confirm browser-local backups, workspace deletion behaviours and sensitive-data-safe logging.
- [ ] Move the local JSON webhook queue and in-memory rate limiting to durable infrastructure before multi-instance operation.
- [ ] Add end-to-end tests for ingestion, evaluation, persistence, failed providers and resume generation.
- [ ] Split the large Express backend into independently testable domain modules.
- [ ] Run builds and tests in CI; validate actual production provider availability and quotas.

No license file is currently included. Use only data and assets that you are authorised to process and distribute.
