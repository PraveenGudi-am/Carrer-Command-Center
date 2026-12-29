# Technical architecture — Career Command Center

## Scope

The current application uses a React client and an Express API, backed by Firebase Authentication and Firestore for user-owned workspace records. AI providers are accessed through the server. The backend accepts different job ingestion paths and coordinates evaluation, tailoring and interview preparation. A browser-local backup and a local webhook JSON queue supplement cloud storage; they are not a distributed processing system.

```mermaid
flowchart TB
    subgraph Browser["React browser workspace"]
        UI["Dashboard · Ingestion · Resumes · Pipeline"]
        AUTHSDK["Firebase identity SDK"]
        CLIENT["apiClient.ts<br/>Bearer token"]
        STORE["firestoreStore.ts<br/>Direct client persistence"]
        LOCAL[("Browser-local backup and preferences")]
        UI --> AUTHSDK
        UI --> CLIENT
        UI --> STORE
        UI <--> LOCAL
    end
    subgraph Firebase["Firebase project"]
        AUTH["Firebase Authentication"]
        RULES["Firestore security rules"]
        DB[("Firestore<br/>workspaces · resumes · jobs<br/>evaluations · variants · prep_kits")]
        RULES --> DB
    end
    AUTHSDK <--> AUTH
    STORE --> RULES
    DB --> STORE
    subgraph Server["Express server — server.ts"]
        API["API routes"]
        GUARD["Firebase token verification<br/>Allowlist / roles / rate limits"]
        IN["Ingestion and enrichment"]
        EVAL["Evaluation orchestration"]
        MATERIAL["Tailor and prep endpoints"]
        MODEL["Model council<br/>Provider fallback"]
        DET["Deterministic scoring<br/>Evidence and eligibility"]
        QUEUE[("Local webhook JSON queue")]
        API --> GUARD
        GUARD --> IN
        GUARD --> EVAL
        GUARD --> MATERIAL
        IN <--> QUEUE
        IN --> MODEL
        EVAL <--> MODEL
        EVAL --> DET
        MATERIAL --> MODEL
    end
    CLIENT --> API
    API -->|Results| UI
    AUTH -.->|Identity verification| GUARD
    IN --> GMAIL["Google Gmail API / job sources"]
    MODEL --> PROVIDERS["Configured AI providers<br/>Gemini · NVIDIA · Groq · xAI"]
    WEBHOOK["External webhook sender"] -->|Shared secret| API
```

Note that the webhook intake uses its shared-secret verification rather than the ordinary Firebase user auth middleware; management endpoints are restricted to authenticated administrators. The frontend persists returned evaluation/generation results through the Firestore SDK. There is no separate backend persistence service for those records.

## AI evaluation and scoring

```mermaid
flowchart TD
    J["Job description and region-matched resume profile(s)"] --> JD["Normalize job input and assess confidence"]
    JD --> OK{"Enough job evidence?"}
    OK -->|No| N["Insufficient Evidence<br/>Unscored"]
    OK -->|Yes| EX["AI requirement extraction / cached requirements"]
    EX --> CLASS["AI evidence classification"]
    CLASS --> VERIFY["Code verifies quote relevance and grounding"]
    CLASS -.-> JUDGE["Optional independent model judge"]
    JUDGE --> VERIFY
    VERIFY --> WEIGHT["Deterministic weighted scoring<br/>Must-have 3 · Nice-to-have 1"]
    WEIGHT --> GATE["Apply must-have and eligibility constraints"]
    GATE --> RESULT["Score, verdict, confidence,<br/>evidence matrix and model audit"]
    RESULT --> HUMAN["Candidate reviews application decision"]
    RESULT --> PERSIST["Persist user-owned evaluation via SDK"]
```

The evaluator uses the model council to choose configured providers and handle recoverable failures. An optional judge is designed to prioritise an independent provider/model and its output is subject to deterministic validation. No scoring method eliminates model errors: job requirements, evidence quotations, eligibility and recommendations require human review. See the executable scoring benchmark tests and implementation for current details.

## Data ownership and integration boundaries

| Data | Current store or boundary | Notes |
| --- | --- | --- |
| Firebase identity | Firebase Authentication | Server validates ID tokens; Firestore checks verified identity |
| Workspace, jobs, resumes | Firestore | Client queries scoped to owner; rules validate ownership and immutable fields |
| Evaluation, tailored variants, prep | Firestore | Records link to owner-controlled job documents |
| Browser backup and preferences | localStorage | Review retention and shared-device behaviour |
| Gmail access token | In-memory client token | Use only with user-authorised Gmail access; keep tokens out of logs |
| Pending webhook intake | Local server queue / file | Bounded local persistence; not shared across instances |
| Provider credentials | Server environment | Never send provider API keys to the client |

## Deployment

- Development: Express hosts the Vite middleware and API routes, using configured runtime secrets.
- Production: build the frontend and serve dist/ from the Express server with NODE_ENV=production; provision a managed runtime, Firebase auth/rules, an explicit allowlist where required, and provider credentials.
- No separate database server, durable queue or multi-instance coordination is implemented in this repository.

## Quality and evolution

Follow the [SDD/TDD workflow](SDD_TDD_WORKFLOW.md). Existing unit tests exercise the scoring, guard and model-routing logic. Implement Firebase Emulator assertions, API integration tests and provider-failure regression tests; confirm the latest Firestore rules after deployment. Refactor backend features into cohesive modules and introduce durable queue/rate-limit infrastructure for future multi-instance deployment. Clearly disclose provider processing and Gmail permissions, and make data export/deletion and retention controls testable.
