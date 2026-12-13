# Product Requirements Document (PRD) — NexLearn AI

> **Document Scope:** Product vision, user personas, functional and non-functional requirements, v1 scope boundaries, and product trade-offs derived directly from the NexLearn AI codebase.

---

## 1. Problem Statement & Vision

Self-directed learners face three compounding friction points when mastering technical and academic subjects:

1. **Fragmented Learning Loops:** Curriculum planning, theory reading, interactive coding practice, concept mapping, quizzing, and spaced repetition live in separate tools.
2. **LLM Reliability & Quota Fragility:** Free-tier and single-provider AI APIs frequently fail mid-generation due to rate limits (`429`), token-per-minute ceilings, or truncated JSON outputs.
3. **Lack of Verifiable Proof:** Self-paced online learning rarely produces structured academic telemetry or tamper-resistant, publicly verifiable completion credentials.

**NexLearn AI** solves this inside a unified **Next.js 16 + React 19 + Prisma/PostgreSQL** platform that synthesizes multi-module curricula on demand, enforces sequential mastery, embeds interactive code and mindmap visualizations, schedules long-term retention via SuperMemo SM-2, and issues QR-verifiable certificates.

---

## 2. Target User Personas

| Persona | Primary Goal | Key Workflows Used |
|---|---|---|
| **Self-Paced Developer / Student** | Master a programming language, framework, or CS topic on a structured daily schedule | AI Course Generator (`/generate`), Immersive Learning Room (`/course/[id]/module/[moduleId]`), Monaco Code Sandbox, Adaptive Quizzes |
| **Certification & Career Switcher** | Build structured mastery and showcase verifiable proof to recruiters on LinkedIn/resumes | Sequential module completion, Mastery Grading, Verifiable Certificate (`/certificate/[id]`), Public QR Verification (`/verify`) |
| **Long-Term / Exam Learner** | Retain dense concepts over weeks without forgetting earlier modules | SuperMemo SM-2 Flashcard Deck (`/flashcards`), Concept Mindmap, Audio Briefing Player, Academic Telemetry (`/reports`) |
| **Recruiter / Verifier (Unauthenticated)** | Independently verify whether a candidate's certificate ID is authentic | Public Certificate Registry API (`/api/public/certificate/[id]`), Public Catalog (`/discover`) |

---

## 3. Core Value Proposition

- **3-to-6 Second Syllabus Synthesis:** Converts `(topic, level, goal, hoursPerDay, duration)` into a structured 5–14 module course preview before committing to the database.
- **2-Page Deep Lecture Standard + Lazy Enrichment:** Modules maintain strict depth (`---page---` delimited 2-page notes, worked examples, executive summary, exercises) via non-blocking background enrichment (`enrichModuleNotes` / `expandModuleSections`).
- **Multi-Provider AI Resilience:** Automatic 3-tier failover across OpenRouter -> Groq (with rolling OTPM budget pacing) -> Google Gemini, paired with LIFO-stack JSON repair (`parseResilientJson`).
- **End-to-End Learning & Retention:** Sequential module locking, 10-question adaptive quizzes, SM-2 spaced repetition, 20-badge gamification engine, 365-day activity heatmap, PDF exports, and IndexedDB offline mode.

---

## 4. Functional Requirements by Domain

### 4.1 Authentication, Verification & Account Security
- **FR-AUTH-01:** Users can register with name, email, strong password (min 8 chars, upper, lower, digit), and optional learning goal (`POST /api/auth/register`), receiving a 6-digit verification OTP and welcome email via Brevo.
- **FR-AUTH-02:** Users can sign in via Email/Password (`credentials` provider), Google OAuth 2.0 (`GoogleProvider`), or internal single-use bypass tokens (`verify-account`, `google-2fa`).
- **FR-AUTH-03:** Users can enable/disable email-based Two-Factor Authentication (2FA), change passwords (with bcrypt verification), verify accounts, change primary email via OTP, and permanently delete their account (`POST/DELETE /api/user/security`, `/api/user/email/*`).
- **FR-AUTH-04:** Password reset uses single-use, 10-minute expiring OTP records stored in `PasswordResetToken` (`POST /api/auth/send-otp`, `POST /api/auth/reset-password`).

### 4.2 Autonomous AI Course Generation & Management
- **FR-CRS-01:** Authenticated users can preview a generated syllabus without persisting to PostgreSQL (`POST /api/courses/generate`), subject to rate limiting (`5 requests / 10 min`).
- **FR-CRS-02:** Module count scales dynamically by difficulty level (`getLevelPageSpecs` in `src/lib/gemini.ts`):
  - **Beginner:** 5–6 modules
  - **Intermediate:** 8–10 modules
  - **Advanced:** 12–14 modules
- **FR-CRS-03:** Saving a course (`POST /api/courses`) persists `Course` and nested `Module` records, triggers non-blocking background enrichment for Module 1 if notes are under 550 words or missing `---page---`, and creates an in-app `Notification`.
- **FR-CRS-04:** Users can toggle enrollment (`PATCH /api/courses/[id]`), view full syllabus/progress (`GET /api/courses/[id]`), or delete/unenroll (`DELETE /api/courses/[id]`).

### 4.3 Immersive Learning Room, Mindmap, Audio & Offline Mode
- **FR-LRN-01 (Sequential Gating):** Accessing Module $N$ (`GET /api/courses/[id]/modules/[moduleId]`) returns `403 Locked` unless Module $N-1$ is marked `completed = true`.
- **FR-LRN-02 (Auto-Enrichment):** Loading a module with thin notes (`< 550` words or missing `---page---`) or thin examples/summary (`< 50` words) triggers background AI enrichment; manual enrichment is exposed via `POST /api/courses/[id]/modules/[moduleId]/enrich`.
- **FR-LRN-03 (Concept Mindmap):** Generates and caches hierarchical JSON concept trees (`root -> concept -> subconcept -> example/deepdive`) in `Module.mindmap` (`POST /api/courses/[id]/modules/[moduleId]/mindmap`), rendered client-side via React Flow and balanced two-sided layout (`src/components/mindmap/layoutEngine.ts`).
- **FR-LRN-04 (Audio Briefing):** Generates conversational 250–350 word TTS-ready scripts tailored to selectable mentor personas (`POST/GET /api/courses/[id]/modules/[moduleId]/audio-summary`).
- **FR-LRN-05 (YouTube References):** Fetches up to 6 relevant educational videos per query (`GET /api/videos/search` via `yt-search`).
- **FR-LRN-06 (Offline Storage):** Supports 1-click full-course caching (courses, modules, flashcards) into browser IndexedDB (`NexLearnOfflineDB` in `src/lib/offlineStorage.ts`).

### 4.4 Adaptive Quizzes & Socratic AI Mentor
- **FR-QUZ-01:** Quiz access (`GET /api/courses/[id]/modules/[moduleId]/quiz`) requires sequential unlock AND current module completion (`module.completed === true`). Lazily generates 10 MCQs (4 options + rationale) if none exist.
- **FR-QUZ-02:** Submitting a quiz (`POST .../quiz`) scores answers server-side, creates a `QuizAttempt`, logs a `StudySession`, evaluates achievements (`Quiz Initiate`, `Flawless`, `Course Conqueror`), and returns per-question rationales.
- **FR-AI-01:** Floating Socratic AI Mentor (`POST /api/ai/chat`) streams responses over Server-Sent Events (`text/event-stream`) using context from the user's active courses and current module notes/examples/summary.

### 4.5 Spaced Repetition (SM-2) Flashcards
- **FR-FC-01:** Lazily generates 8–10 module flashcards via AI inside a DB transaction (`POST /api/courses/[id]/modules/[moduleId]/flashcards`).
- **FR-FC-02:** Global deck (`GET /api/user/flashcards`) aggregates due, tomorrow, weekly, learning, and mastered (`interval >= 21` or `repetitions >= 4`) cards across all user courses.
- **FR-FC-03:** Reviewing a card (`POST /api/user/flashcards` or `POST .../flashcards/review`) executes the SM-2 adaptation on a `0..3` quality scale (`Again`, `Hard`, `Good`, `Easy`) and updates `interval`, `easeFactor` (floor `1.3`), `repetitions`, `dueDate`, and `status`.

### 4.6 Analytics, Gamification, Bookmarks & Discovery
- **FR-ANL-01:** Dashboard telemetry (`GET /api/user/stats`) computes streaks, 7-day study minutes, 365-day heatmap, daily target (`40` min / `1` quiz), points (`10/module + 5/quiz-score-pt + 50/achievement`), resume CTA, and personalized recommendations.
- **FR-ANL-02:** Reports (`GET /api/reports?range=7d|30d|all`) provide quiz trends, course completion, weekly study minutes, accuracy, weak areas (`< 75%`), and email PDF scorecard export (`POST /api/user/stats/email`).
- **FR-ANL-03:** Activity calendar (`GET /api/user/activity-calendar`) aggregates daily contribution levels (`0..4`), current streak, and longest streak across 5 activity types.
- **FR-GAM-01:** `syncUserAchievements` (`src/lib/achievements.ts`) evaluates 20 canonical milestones across learning, quiz, streak, and course categories.
- **FR-DSC-01:** Public catalog (`GET /api/public/courses`) merges `isPublic = true` PostgreSQL courses with 6 curated flagship masterclasses, supporting search/filter/sort and 1-click cloning into a user's library (`POST /api/public/courses/[id]`).

### 4.7 Cryptographic Certificates & Public Registry
- **FR-CRT-01:** Completed courses expose public verification at `GET /api/public/certificate/[id]` (matching by `course.id`, `NXL-` prefix, or `certificateId`).
- **FR-CRT-02:** Certificate page (`/certificate/[id]`) embeds a QR code pointing to `/verify?id=<certificateId>`, exports A4 Landscape PDF (`html2canvas` + `jsPDF`) and PNG, and emails PDF attachments via Brevo (`POST /api/user/certificate/email`).

---

## 5. Non-Functional Requirements (NFRs)

| Category | Target / Implementation | Codebase Evidence |
|---|---|---|
| **AI Availability & Resilience** | Survive single-provider `429` / outage without failing user request | 3-tier cascade (OpenRouter -> Groq -> Gemini), cooldown map, `parseResilientJson`, deterministic fallback generators (`src/lib/gemini.ts`) |
| **Latency & Responsiveness** | Instant course save (`<200ms` DB write) & low-latency chat start | Preview decoupled from DB save; background Module 1 pre-enrichment; SSE streaming in `/api/ai/chat` |
| **Rate Limiting & Abuse Protection** | Bounded AI & auth endpoint usage | Upstash Redis sliding-window limiter with automatic in-memory fallback (`src/lib/ratelimit.ts`) |
| **Security Headers** | Defense against clickjacking, MIME-sniffing, XSS | `X-Frame-Options: DENY`, `HSTS`, `nosniff`, `Permissions-Policy`, `CSP` (`next.config.mjs`) |
| **Serverless DB Scalability** | Safe connection reuse under Vercel serverless concurrency | Neon pooled `DATABASE_URL` + unpooled `DIRECT_DATABASE_URL` + global Prisma singleton (`src/lib/prisma.ts`) |
| **Data Integrity** | Prevent orphaned child records on course/user deletion | `onDelete: Cascade` across all foreign keys (`prisma/schema.prisma`) |

---

## 6. Scope Boundaries (v1 vs. Future Roadmap)

| In Scope (Implemented in v1) | Out of Scope / Future Scope |
|---|---|
| Single-tenant learner accounts (Credentials + Google OAuth + Email 2FA) | Team/Enterprise RBAC, instructor/admin portals, cohort billing |
| 3-provider AI cascade for text/JSON generation & streaming SSE chat | Real-time server-side code execution runner (Docker sandbox execution) — current sandbox is client-side Monaco + worked demonstrations |
| Browser TTS / script-based audio briefings (`audio-script.ts`) | Server-side neural audio file synthesis (MP3/WAV storage on S3/Blob) |
| IndexedDB offline caching for courses, modules, and flashcards | Full background Conflict-Resolution Sync Engine for offline quiz submissions |
| Email-based OTP 2FA & Brevo transactional PDF delivery | TOTP Authenticator App (`speakeasy`) QR enrollment (`twoFactorSecret` currently stores `vtk_` bypass tokens) |

---

## 7. Key Product Trade-Offs

1. **Preview-Then-Save Course Flow (`/api/courses/generate` -> `/api/courses`):** Generating the syllabus without saving prevents orphan/abandoned courses from polluting PostgreSQL while keeping the "save" action instantaneous.
2. **Lazy Enrichment on Module Open vs. Eager Full-Course Generation:** Generating 900-word notes for 12–14 modules in one request would exceed serverless function timeouts and token limits. Generating compact outlines first and enriching Module 1 in the background (and subsequent modules on-demand) keeps generation fast (~3–6s) while guaranteeing textbook depth when studying.
3. **Stateless JWT Sessions vs. Database Sessions:** Using NextAuth `strategy: 'jwt'` avoids a database lookup on every edge middleware check and API call, trading off instant server-side session revocation for lower latency on serverless deployments.
4. **Client-Side High-DPI Certificate PDF Rendering (`html2canvas` + `jsPDF`) vs. Server-Side Puppeteer:** Rendering the certificate PDF in the browser avoids bundling headless Chromium in Vercel serverless functions (~50MB limit), keeping deployments lightweight.
