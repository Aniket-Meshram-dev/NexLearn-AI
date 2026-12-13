# System Architecture Document (HLD & LLD) — NexLearn AI

> **Document Scope:** High-Level Design (HLD), Low-Level Design (LLD) of core engines, end-to-end Sequence Diagrams, and System Design trade-offs grounded directly in the NexLearn AI repository.

---

## 1. High-Level Design (HLD)

NexLearn AI uses a **unified full-stack Next.js 16 (App Router) architecture** deployed on Vercel Serverless Functions, backed by **Neon Serverless PostgreSQL** (via Prisma ORM), an **Upstash Redis** rate-limiting layer, a **3-tier Multi-Provider AI Cascade**, and **Brevo** for transactional emails.

```mermaid
flowchart TB
    User["Learner / Verifier Browser (React 19 + PWA + IndexedDB)"]
    MW["Next.js Edge Middleware (middleware.ts - NextAuth JWT Guard)"]
    Pages["App Router Pages & UI (Dashboard, Learning Room, Mindmap, Quiz, Flashcards, Certificate)"]
    API["Next.js Route Handlers (src/app/api/**)"]
    RL["Rate Limiter (src/lib/ratelimit.ts - Upstash Redis / Memory Fallback)"]
    AI["3-Tier AI Resilience Engine (src/lib/gemini.ts)"]
    OR["1st: OpenRouter Free Models (1M Context)"]
    GQ["2nd: Groq SDK (OTPM-Paced Ultra-Fast Inference)"]
    GM["3rd: Google Gemini Flash REST API"]
    DB[("Neon Serverless PostgreSQL (Pooled DATABASE_URL + Prisma)")]
    Brevo["Brevo v3 SMTP REST API (OTP, 2FA, Certificates, Reports)"]
    YT["YouTube Search Scraper (yt-search)"]
    OAuth["Google OAuth 2.0"]

    User -->|"HTTPS Request"| MW
    MW -->|"Authorized Page"| Pages
    User -->|"REST / SSE Fetch"| API
    Pages -->|"Client Data Fetch"| API
    API -->|"Auth & Ownership Check"| DB
    API -->|"Sliding Window Check"| RL
    API -->|"Course / Notes / Quiz / Mindmap / Chat"| AI
    AI -->|"Tier 1"| OR
    OR -.->|"Failover / Cooldown"| GQ
    GQ -.->|"Failover / Cooldown"| GM
    API -->|"CRUD / Transactions"| DB
    API -->|"Transactional Email + PDF"| Brevo
    API -->|"Video Lookup"| YT
    API <-->|"OAuth Callback"| OAuth
```

### Architectural Layer Responsibilities

| Layer | Responsibility | Key Files |
|---|---|---|
| **Edge Gate** | Protects authenticated app routes (`/dashboard`, `/course`, `/generate`, `/reports`, `/settings`, `/profile`, `/bookmarks`, `/achievements`, `/notifications`, `/flashcards`) using NextAuth JWT middleware | [middleware.ts](../middleware.ts) |
| **API Control Plane** | 37 Route Handlers handling Auth, Courses, Modules, AI Chat SSE, Quizzes, SM-2 Flashcards, Analytics, Public Registry, and User Security | `src/app/api/**/route.ts` |
| **AI Resilience Layer** | 3-provider cascade, OTPM token pacing, cooldown registry, request deduplication, LIFO JSON repair, deterministic fallbacks | [src/lib/gemini.ts](../src/lib/gemini.ts) |
| **Domain & Security Libs** | Auth config, Zod validation, Rate limiting, Achievement sync, Audio script builder, Brevo mailer, Offline IndexedDB | `src/lib/*` |
| **Persistence Layer** | Prisma Client singleton with Neon pooled connection (`DATABASE_URL`) and direct migration URL (`DIRECT_DATABASE_URL`) | [src/lib/prisma.ts](../src/lib/prisma.ts), [prisma/schema.prisma](../prisma/schema.prisma) |

---

## 2. Low-Level Design (LLD)

### 2.1 Dual/Multi-Provider AI Cascade & Resilience Engine (`src/lib/gemini.ts`)

`callAiWithFallback()` implements a deterministic 3-tier waterfall designed to maximize free-tier throughput while preventing cascading quota burn:

1. **Tier 1 — OpenRouter Free Models (`callOpenRouterApi`):**
   - Iterates through `OPENROUTER_FREE_MODELS` (`liquid/lfm-2.5-2.6b:free`, `cohere/north-mini-code:free`, `inclusionai/ling-3.0-flash-vl:free`, `nex-agi/nex-n2.5-pro:free`) with a `25000ms` `AbortController` timeout.
   - Detects account-wide daily limits (`isHardDailyCapError`: `free-models-per-day`, `per day`, `daily limit`, `free_tier_requests`) and immediately cools down the entire OpenRouter provider for `5 minutes` (`PROVIDER_COOLDOWN_MS`) rather than burning 4 failing requests.
   - Transient failures (`429`, `5xx`, timeouts) are re-queued **at most once per model** using `extractRetryDelayMs()` (capped at `MAX_RETRY_WAIT_MS = 15000ms`).

2. **Tier 2 — Groq Engine with OTPM Budget Pacing (`callGroqApi`):**
   - Candidate models: `qwen/qwen3.8-27b` (ceiling `1000` tokens), `openai/gpt-oss-120b` (`4500`), `openai/gpt-oss-20b` (`4500`).
   - **Budget-First Ordering (`orderGroqModelsByBudget`):** Prioritizes models whose output ceiling can satisfy `requestedMaxTokens` without truncation.
   - **Rolling OTPM Ledger (`reserveGroqOutputBudget`):** Tracks output tokens over a rolling 60-second window against `GROQ_OTPM_BUDGET = 900`. If saturated, pauses briefly (bounded by `GROQ_PACING_MAX_WAIT_MS`, default `8000ms`) rather than tripping instant `429 OTPM` errors.
   - **Auto-Salvage (`salvageFailedGeneration`):** If Groq throws `json_validate_failed` (`400`) but includes `err.error.failed_generation` (>20 chars), recovers and returns the partial text for downstream JSON repair.

3. **Tier 3 — Google Gemini Flash REST API (`callGeminiApi`):**
   - Cycles across `GEMINI_MODELS` (`gemini-3.6-flash`, `gemini-flash-latest`, `gemini-flash-lite-latest`, `gemini-2.5-flash`, `gemini-2.0-flash`), treating each model ID as an independent quota bucket (`MODEL_COOLDOWN_MS = 20 minutes`).
   - Honors short provider retry hints (`<= QUOTA_HINT_RETRY_MS = 6000ms`) once before cooling down the model.

4. **Resilient JSON Parser (`parseResilientJson`):**
   - Strips markdown fences -> parses directly -> strips trailing commas -> runs a **LIFO bracket/brace stack state machine** (respecting string escapes) to close truncated objects/arrays -> if still invalid, slices back to the last clean comma and recurses.

5. **In-Flight Deduplication & Failure Cooldown (`enrichModuleNotes` / `expandModuleSections`):**
   - Uses `enrichInFlight` (`Map<string, Promise<...>>`) keyed by `topic::moduleTitle` so concurrent callers (course creation pre-warm + module page `GET` auto-enrich + manual `POST .../enrich`) share a single AI call.
   - Applies a `3-minute` `ENRICH_FAILURE_COOLDOWN_MS` per module key so UI reloads do not hammer exhausted providers.

### 2.2 Streaming Socratic AI Mentor (`src/app/api/ai/chat/route.ts`)

- Validates session + `aiChat` rate limit (`30 req/min`) + `aiChatSchema` (`src/lib/validators.ts`).
- Injects personalized context: up to 5 recent user courses + full notes/examples/summary of the active `moduleId` (verified for ownership) + last 6 history messages.
- **Fast Path:** Streams directly from Groq (`qwen/qwen3.8-27b` -> `openai/gpt-oss-20b` -> `openai/gpt-oss-120b`, `stream: true`) as Server-Sent Events (`data: {"content": "..."}\n\n`).
- **Fallback Path:** If all Groq streaming models fail, calls `callAiWithFallback` (non-streaming) and chunks the result into 3-word SSE frames at `25ms` intervals so the client stream parser stays uniform.

### 2.3 SuperMemo SM-2 Spaced Repetition Engine

Implemented in `POST /api/user/flashcards` and `POST /api/courses/[id]/modules/[moduleId]/flashcards/review`:

- **Quality Scale (`0..3`):** `0 = Again`, `1 = Hard`, `2 = Good`, `3 = Easy`.
- **Interval & Repetition State Transition:**
  - If `quality < 2` (lapse): `repetitions = 0`, `interval = 1` day, `status = 'relearning'`.
  - If `quality >= 2` (success):
    - `repetitions === 0` -> `interval = 1`
    - `repetitions === 1` -> `interval = 6`
    - `repetitions >= 2` -> `interval = Math.ceil(interval * easeFactor)`
    - `repetitions++`, `status = 'review'` (or `'learning'` on initial creation).
- **Ease Factor Update:**
  $$\text{EF}' = \max\Big(1.3,\; \text{EF} + 0.1 - (3 - q)\cdot\big(0.12 + (3 - q)\cdot 0.05\big)\Big)$$
- **Mastery Classification (`GET /api/user/flashcards`):** A card is counted as **mastered** when `interval >= 21` days OR `repetitions >= 4`.

### 2.4 Interactive Concept Mindmap Engine

1. **Generation (`src/lib/gemini.ts -> generateMindmap`):** Prompts the AI cascade for a 4-level JSON hierarchy (`root` -> `concept` -> `subconcept` -> `example` / `deepdive`), falling back to a 4-pillar structural tree if two attempts fail.
2. **Normalization (`src/components/mindmap/parser.ts`):** `parseMindmapData()` supports raw JSON objects, JSON strings, and legacy Mermaid `mindmap` text syntax via indentation-stack parsing (`parseMermaidMindmap`).
3. **Balanced 2-Sided Layout (`src/components/mindmap/layoutEngine.ts`):** `calculateBalancedLayout()` anchors `root` at `(0, 0)`, splits primary concept branches evenly (`idx % 2 === 0` Right, odd Left), recursively computes collision-free subtree heights (`SIBLING_GAP_Y = 52`, `LEVEL_SPACING_X = 90`), and outputs `@xyflow/react` nodes and edges.

### 2.5 Cryptographic Verifiable Credentials & Registry

- **Completion Trigger:** Course completion is tracked on `Course.completed`, `Course.grade`, `Course.masteryPercentage`, and `Course.certificateId` (unique).
- **Public Verification (`GET /api/public/certificate/[id]`):** Strips optional `NXL-` prefix and matches against `Course.id`, case-insensitive `Course.id` prefix, or `Course.certificateId`, verifying `course.completed === true`.
- **Client QR & PDF Export (`src/app/certificate/[id]/page.tsx`):** Encodes `${origin}/verify?id=${cert.certificateId}` into a `480px` QR code (error correction `Q`) via `qrcode`, captures the diploma DOM at `2.5x` scale via `html2canvas`, and exports A4 Landscape PDF via `jsPDF` (and optionally base64-encodes it for Brevo email attachment via `POST /api/user/certificate/email`).

---

## 3. Sequence Diagrams

### 3.1 Autonomous Course Generation, AI Fallback & Persistence

```mermaid
sequenceDiagram
    actor Learner
    participant UI as Course Studio (/generate)
    participant GenAPI as POST /api/courses/generate
    participant RL as Upstash RateLimiter
    participant AI as callAiWithFallback
    participant SaveAPI as POST /api/courses
    participant DB as Neon PostgreSQL

    Learner->>UI: Submit topic, level, goal, hoursPerDay, duration
    UI->>GenAPI: POST payload
    GenAPI->>RL: applyRateLimit("courseGen", userId)
    alt Rate limit exceeded
        RL-->>GenAPI: success=false (retryAfter)
        GenAPI-->>UI: 429 Too Many Requests
    else Allowed
        GenAPI->>AI: generateCourse(topic, level, goal, hours, duration)
        AI->>AI: Try OpenRouter -> Groq (OTPM paced) -> Gemini
        AI-->>GenAPI: CourseData (parseResilientJson)
        GenAPI-->>UI: 200 OK { coursePreview }
        Learner->>UI: Click "Save & Enroll"
        UI->>SaveAPI: POST { preGeneratedCourse, enrolled }
        SaveAPI->>DB: prisma.course.create (with nested Modules)
        SaveAPI-->>UI: 201 Created { course }
        Note over SaveAPI,AI: Fire-and-forget Module 1 enrichModuleNotes() if < 550 words
        SaveAPI->>AI: enrichModuleNotes(Module 1)
        AI-->>SaveAPI: Enriched 2-page notes, examples, summary, exercises
        SaveAPI->>DB: prisma.module.update (Module 1)
    end
```

### 3.2 Authentication, Account Verification & 2FA Flow

```mermaid
sequenceDiagram
    actor User
    participant Login as Login / OAuth UI
    participant Auth as NextAuth ([...nextauth])
    participant RegAPI as POST /api/auth/register
    participant VerAPI as POST /api/auth/verify-account
    participant G2FA as POST /api/auth/google-2fa-verify
    participant DB as Neon PostgreSQL
    participant Mail as Brevo SMTP API

    alt New Credentials Registration
        User->>RegAPI: POST { name, email, password }
        RegAPI->>DB: Create User (bcrypt cost 12, OTP, vtk_ bypassToken)
        RegAPI-->>Mail: Send Verification OTP + Welcome Email
        RegAPI-->>User: 201 Created { userId, bypassToken }
        User->>VerAPI: POST { email, otp }
        VerAPI->>DB: Verify OTP -> set isVerified=true, fresh vtk_ token
        VerAPI-->>Login: signIn("verify-account", { userId, bypassToken })
    else Google OAuth + 2FA Enabled
        User->>Login: Sign in with Google
        Login->>Auth: OAuth Callback -> callbacks.signIn()
        Auth->>DB: Check dbUser.twoFactorEnabled
        Auth->>DB: Store 6-digit OTP (10 min TTL)
        Auth->>Mail: send2FAEmail(email, otp)
        Auth-->>Login: Redirect to /auth/2fa?email=...
        User->>G2FA: POST { email, otp }
        G2FA->>DB: Validate OTP -> issue short-lived btk_ token (2 min TTL)
        G2FA-->>Login: signIn("google-2fa", { userId, bypassToken })
    end
    Auth-->>User: Issue HttpOnly NextAuth JWT Session Cookie (30 days)
```

### 3.3 Certificate Issuance & Public QR Verification

```mermaid
sequenceDiagram
    actor Graduate
    actor Recruiter
    participant CertPage as /certificate/[id]
    participant VerifyUI as /verify
    participant PubAPI as GET /api/public/certificate/[id]
    participant EmailAPI as POST /api/user/certificate/email
    participant DB as Neon PostgreSQL
    participant Mail as Brevo API

    Graduate->>CertPage: Open completed course certificate
    CertPage->>PubAPI: GET /api/public/certificate/[id]
    PubAPI->>DB: Find Course by id / NXL prefix / certificateId
    alt Course not found or completed=false
        PubAPI-->>CertPage: 404 { valid: false }
    else Valid completed course
        PubAPI-->>CertPage: 200 { valid: true, certificate }
        CertPage->>CertPage: Generate QR Code (/verify?id=certId)
        Graduate->>CertPage: Click "Email Certificate PDF"
        CertPage->>CertPage: Render DOM -> html2canvas (2.5x) -> jsPDF base64
        CertPage->>EmailAPI: POST { courseId, pdfBase64 }
        EmailAPI->>Mail: sendCertificateEmail() with PDF attachment
    end
    Recruiter->>VerifyUI: Scan QR or enter Certificate ID
    VerifyUI->>PubAPI: GET /api/public/certificate/[id]
    PubAPI-->>VerifyUI: Verified recipient, course, grade, mastery%, issueDate
```

---

## 4. Engineering Trade-Offs & Interview Discussion Points

| Decision | Chosen Approach | Alternative Considered | Rationale & Scaling Plan |
|---|---|---|---|
| **AI Reliability** | 3-provider cascade (OpenRouter -> Groq -> Gemini) + in-memory cooldowns | Single provider SDK (e.g., OpenAI or Gemini only) | Eliminates single-provider quota outages at zero extra infrastructure cost. **At 100k+ users:** move `cooldownRegistry` and `groqOutputLedger` from process memory to Redis so cooldowns share across serverless instances. |
| **Database Connectivity** | Neon Serverless Postgres (`DATABASE_URL` pooled + `DIRECT_DATABASE_URL` migrations) | Self-hosted Postgres / SQLite | Prevents connection exhaustion across ephemeral Vercel lambdas while keeping Prisma `db push`/`migrate` reliable. |
| **Session Management** | Stateless JWT (`strategy: 'jwt'`, 30-day maxAge) | Database sessions (`Session` table lookups) | Edge middleware (`middleware.ts`) validates sessions with zero DB roundtrips. Trade-off: immediate token revocation requires a Redis blocklist or shorter JWT TTL. |
| **Rate Limiting** | Upstash Redis sliding window + in-memory Map fallback (`src/lib/ratelimit.ts`) | Pure in-memory rate limit | In-memory alone resets per serverless cold start; Upstash enforces global limits in production while in-memory keeps local dev dependency-free. |
| **Long-Running Course Enrichment** | Non-blocking background promise for Module 1 + on-demand GET/POST enrich | Synchronous generation of all 14 modules upfront | Upfront 14-module deep generation risks Vercel function timeouts and Groq OTPM limits. **At scale:** move background enrichment to a durable queue (Vercel Queues / BullMQ / Inngest) because fire-and-forget promises may terminate early after HTTP response on strict serverless runtimes. |
| **Offline Mode** | Native IndexedDB (`NexLearnOfflineDB`) | `localStorage` | `localStorage` caps at ~5–10MB and blocks the main thread; IndexedDB stores full 2-page Markdown notes, exercises, and flashcard decks asynchronously. |
