# Testing Strategy, Verification Scripts & Quality Matrix — NexLearn AI

> **Document Scope:** Inventory of existing verification and Playwright automation scripts (`scripts/`, `package.json`), critical-path test case matrix, and recommended CI/CD test pyramid.

---

## 1. Existing Verification & Build Scripts

### 1.1 NPM Quality Gates (`package.json`)
| Command | Tool | Purpose |
|---|---|---|
| `npm run type-check` | `tsc --noEmit` | Static TypeScript type verification across app, APIs, and libs |
| `npm run lint` | `eslint` (`eslint-config-next`) | Next.js / React lint rules & hook checks |
| `npm run build` | `prisma generate && next build` | Full production Turbopack compilation & Prisma client generation |

### 1.2 Automated Verification & Showcase Scripts (`scripts/`)
| Script | Runner | What It Verifies |
|---|---|---|
| [scripts/verify-ai-resilience.mts](../scripts/verify-ai-resilience.mts) | `node scripts/verify-ai-resilience.mts` | Stubbed deterministic test suite (5 scenarios, zero live AI quota used) for `src/lib/gemini.ts`: OpenRouter daily-cap fast-fail & cooldown, Groq OTPM token clamping (`4200 -> 1000`) & model ordering, `json_validate_failed` retry, Gemini `retryDelay` honoring, concurrent `enrichModuleNotes` deduplication, and 3-min failure cooldown. |
| [scripts/capture-showcase.mjs](../scripts/capture-showcase.mjs) | Playwright (`chromium`) | End-to-end smoke navigation & screenshot capture across 16 platform routes (Landing, Login, Dashboard, Course Generator, Curriculum, Learning Module, Mindmap, Quiz, Result, Flashcards, Reports, Achievements, Certificate, Discover, Profile, Settings). |
| [scripts/record-walkthrough.mjs](../scripts/record-walkthrough.mjs) | Playwright + `ffmpeg-static` | Full-platform 1080p walkthrough recording across 17 interactive user flows, verifying `/api/auth/callback/credentials` session cookie creation and page rendering. |

---

## 2. Critical-Path Test Case Matrix

| ID | Domain | Precondition | Test Steps | Expected Result |
|---|---|---|---|---|
| **TC-AI-01** | AI Resilience | `OPENROUTER_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` set; OpenRouter returns `429 free-models-per-day` | Call `callAiWithFallback({ max_tokens: 4200 })` twice | OpenRouter aborts after 1 attempt and enters 5-min cooldown; 2nd call skips OpenRouter (`0` requests); Groq tries `openai/gpt-oss-120b` before `qwen/qwen3.8-27b` (`max_tokens` clamped to `1000`). |
| **TC-AI-02** | Enrich Dedupe | Concurrent calls for same `(topic, moduleTitle)` | `Promise.all([enrichModuleNotes(...), enrichModuleNotes(...)])` | Only **1** upstream AI request is issued; both callers receive identical `---page---` delimited notes. |
| **TC-AUTH-01** | Registration & OTP | Unused email, valid `registerSchema` password | `POST /api/auth/register` -> `POST /api/auth/verify-account` with OTP -> `signIn('verify-account')` | `201 Created`, `isVerified` transitions to `true`, `vtk_` bypass token is consumed (`twoFactorSecret = null`), JWT session issued. |
| **TC-AUTH-02** | Google 2FA | Google user with `twoFactorEnabled = true` | Complete Google OAuth -> submit OTP to `/api/auth/google-2fa-verify` -> `signIn('google-2fa')` | Login redirects to `/auth/2fa`, `btk_` token expires after 2 min and is single-use. |
| **TC-CRS-01** | Rate Limiting | Authenticated user sends 6 requests in <10 min | Call `POST /api/courses/generate` 6 times | First 5 return `200`; 6th returns `429` with `Retry-After` and `X-RateLimit-*` headers. |
| **TC-LRN-01** | Sequential Gating | Course with Module 1 (`completed=false`) and Module 2 | `GET /api/courses/[id]/modules/[module2Id]` | Returns `403 { isLocked: true }` until Module 1 is marked `completed=true` via `PUT`. |
| **TC-QUZ-01** | Quiz Gate & Scoring | Module 1 `completed=true`, 10-question quiz exists | `POST /api/courses/[id]/modules/[module1Id]/quiz` with answers | Returns `score`, `percentage`, `results`, creates `QuizAttempt` and `StudySession`, unlocks `Quiz Initiate` (and `Flawless` if 100%). |
| **TC-SM2-01** | SM-2 Spaced Repetition | New flashcard (`repetitions=0`) | Review with `quality=2` (`Good`), then `quality=2`, then `quality=0` (`Again`) | Intervals progress `1` day -> `6` days -> resets to `1` day (`repetitions=0`, `status='relearning'`, `easeFactor >= 1.3`). |
| **TC-CRT-01** | Public Certificate | Course with `completed=true` and `certificateId` | `GET /api/public/certificate/[id]` (unauthenticated) | Returns `200 { valid: true, certificate }` with recipient name, grade, mastery%, and issue date; incomplete course returns `404 { valid: false }`. |
| **TC-SEC-01** | IDOR Protection | User A owns Course X; User B authenticated | User B calls `GET/PATCH/DELETE /api/courses/[X]` | Returns `404` / no rows updated; User B cannot read or mutate User A's course. |

---

## 3. Observed Testing Gaps & Recommended CI/CD Pyramid

### Current Gaps
1. **No Unit Test Runner Configured:** There is no `vitest` / `jest` suite or `npm test` script yet for pure unit tests (e.g., `parseResilientJson`, SM-2 math, `parseMindmapData`, `validators.ts`).
2. **Playwright Scripts Target Showcase Only:** `scripts/capture-showcase.mjs` and `scripts/record-walkthrough.mjs` capture UI flows rather than asserting API contracts or negative/error states.
3. **No GitHub Actions CI Workflow:** `type-check`, `lint`, `verify-ai-resilience.mts`, and `build` are run manually rather than automatically on PRs.

### Recommended Test Pyramid for Production CI
1. **Unit Tests (Fast, Pure):** `parseResilientJson`, `getLevelPageSpecs`, SM-2 interval/ease calculation, `parseMindmapData`, Zod `registerSchema` / `courseGenerateSchema` edge cases.
2. **Mocked Resilience & API Integration Tests:** Keep `node scripts/verify-ai-resilience.mts` in CI; add Route Handler tests with mocked Prisma/NextAuth verifying `401`, `403`, `404`, and `429` boundaries.
3. **E2E Smoke Suite (Playwright):** Run against `next build && next start` with seeded test DB covering Login -> Generate Preview -> Save Course -> Complete Module -> Quiz -> Certificate Verification.
