# Security, Authentication & Threat Model — NexLearn AI

> **Document Scope:** Authentication flows, edge & API authorization, rate limiting, input validation, HTTP security headers, OWASP threat controls, and observed security hardening opportunities.

---

## 1. Authentication Architecture (`src/lib/auth.ts`)

NexLearn AI uses **NextAuth v4** with `PrismaAdapter(prisma)` and a **stateless JWT session strategy** (`maxAge: 30 days`).

### 1.1 Supported Providers
1. **Credentials Provider (`credentials`):**
   - Verifies email + password using `bcryptjs.compare()` against a cost-12 hash (`register` & `reset-password` use `12`; `changePassword` uses `10`).
   - Rejects Google-only accounts (`!user.password`) with `"Please sign in with Google"`.
   - If `user.twoFactorEnabled === true`, issues a `crypto.randomInt(100000, 1000000)` 6-digit OTP (10-minute expiry), emails it via Brevo (`send2FAEmail`), and throws `2FA_REQUIRED` until the OTP is submitted.
2. **Google OAuth 2.0 (`GoogleProvider`):**
   - On `signIn` callback, enforces first-time account verification (unless `hasSkippedVerification` is set) and email 2FA challenge if `dbUser.twoFactorEnabled` is enabled, redirecting to `/auth/2fa`.
3. **Internal Verification Bypass Providers (`verify-account` & `google-2fa`):**
   - Accept only cryptographically random single-use prefixes (`vtk_<32 hex>` for account verification/skip, `btk_<32 hex>` for Google 2FA with 2-minute TTL) and immediately nullify `twoFactorCode` / `twoFactorSecret` / `twoFactorExpires` upon consumption.

### 1.2 Cookie Hardening (`src/lib/auth.ts`)
In production (`NODE_ENV === 'production'`):
- Session token: `__Secure-next-auth.session-token` (`httpOnly: true`, `sameSite: 'lax'`, `secure: true`).
- CSRF token: `__Host-next-auth.csrf-token` (`httpOnly: true`, `sameSite: 'lax'`, `secure: true`).
- Callback URL: `__Secure-next-auth.callback-url` (`sameSite: 'lax'`, `secure: true`).

---

## 2. Authorization & Route Protection

### 2.1 Edge Middleware (`middleware.ts`)
NextAuth middleware protects all authenticated page routes:
`/dashboard/:path*`, `/course/:path*`, `/generate/:path*`, `/reports/:path*`, `/settings/:path*`, `/profile/:path*`, `/bookmarks/:path*`, `/achievements/:path*`, `/notifications/:path*`, `/flashcards/:path*`.

### 2.2 API-Level Ownership & Step-Up Controls
- **Session Gate:** All private API handlers under `/api/courses/*`, `/api/ai/*`, `/api/reports`, and `/api/user/*` call `getServerSession(authOptions)` and fail closed with `401 Unauthorized`.
- **Resource Ownership (IDOR Prevention):**
  - Course routes filter by `{ id, userId: session.user.id }`.
  - Module/Quiz/Mindmap/Flashcard/Audio routes query `{ id: moduleId, courseId: id, course: { userId: session.user.id } }`.
  - Global flashcard review (`POST /api/user/flashcards`) verifies `flashcard.module.course.userId === session.user.id`.
  - Bookmarks and Notifications scope all `updateMany`/`deleteMany` queries with `userId: session.user.id`.
- **Sequential Integrity:** Module and Quiz endpoints check `orderIndex` ordering and return `403 Locked` if prerequisite modules or current module completion is missing.
- **Step-Up Re-Authentication on Sensitive Actions:**
  - `DELETE /api/user/security` requires `confirmation === "DELETE"` AND current account password verification (when `user.password` exists) before cascading deletion.
  - `POST /api/user/email/request-change` sends the 6-digit OTP to the **existing** verified email address (`session.user.email`) rather than the unverified target email.

---

## 3. Rate Limiting & Input Validation

### 3.1 Distributed Sliding-Window Rate Limiter (`src/lib/ratelimit.ts`)
Uses **Upstash Redis** (`@upstash/ratelimit`, prefix `nexlearn:rl:`) when `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are set, with automatic failover to an in-memory sliding-window `Map` (pruned every 5 minutes via `.unref()` timer):

| Limiter Key | Configured Window & Cap | Currently Enforced On |
|---|---|---|
| `courseGen` | `5` requests / `10 minutes` | `POST /api/courses/generate` (keyed by `userId`) |
| `aiChat` | `30` requests / `1 minute` | `POST /api/ai/chat` (keyed by `userId`) |
| `otp` | `5` requests / `10 minutes` | Defined in `ratelimit.ts` *(not yet wired to `/api/auth/send-otp`)* |
| `auth` | `10` requests / `15 minutes` | Defined in `ratelimit.ts` *(not yet wired to `/api/auth/register`)* |

### 3.2 Schema Validation (`src/lib/validators.ts`)
Zod v4 schemas enforce strict bounds via `parseBody()`:
- `courseGenerateSchema`: `topic` (`1..200`), `level` enum, `goal` enum, `hoursPerDay` (`1..12`), `duration` (`<=50`).
- `aiChatSchema`: `message` (`1..2000`), `history` (`<=20` messages, role enum).
- `registerSchema`: `name` (`1..100`), valid `email`, `password` (`8..128`, upper + lower + digit).
- `flashcardReviewSchema`: `flashcardId` non-empty, `quality` integer `0..3`.

---

## 4. HTTP Security Headers (`next.config.mjs`)

Applied globally to `/:path*`:
- `X-Frame-Options: DENY` (clickjacking protection)
- `X-Content-Type-Options: nosniff` (MIME-sniffing prevention)
- `Strict-Transport-Security: max-age=63072000; includeSubDomains; preload`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(self), geolocation=()` (allows mic only on same origin for voice mentor)
- `Content-Security-Policy`: `default-src 'self'`, `frame-src 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.

---

## 5. Threat Matrix & Hardening Recommendations

| Threat / OWASP Category | Current Control | Observed Gap / Next Hardening Step |
|---|---|---|
| **Broken Object Level Auth (IDOR)** | `userId: session.user.id` enforced on courses, modules, quizzes, bookmarks, flashcards | `POST /api/user/bookmarks` accepts any `moduleId` without checking if the module belongs to the user or a public course; add ownership/public check. |
| **Brute-Force / OTP Enumeration** | `send-otp` returns generic message when user missing; `crypto.randomInt` 6-digit OTPs expire in 10 min | Wire existing `'otp'` and `'auth'` limiters from `src/lib/ratelimit.ts` into `/api/auth/send-otp`, `/api/auth/register`, `/api/auth/verify-account`, and `/api/auth/google-2fa-verify`, plus add max failed-attempt lockouts. |
| **AI Cost / Quota Exhaustion** | `courseGen` and `aiChat` rate-limited; `enrichModuleNotes` deduplicates concurrent calls | Add `courseGen` or module rate limiting on `POST /api/courses`, `POST .../enrich`, `POST .../mindmap`, and `POST .../audio-summary`. |
| **XSS / Script Injection** | CSP headers, React JSX escaping, `serverExternalPackages` | CSP currently includes `'unsafe-inline' 'unsafe-eval'` in `script-src` for Next.js/Monaco compatibility; migrate to nonce-based CSP if stricter isolation is needed. |
| **Raw SQL Usage** | Parameterized `$queryRawUnsafe` / `$executeRawUnsafe` (`$1, $2, $3`) in `courses/[id]/route.ts` and `user/stats/route.ts` | Replace raw SQL `enrolled` hotpatches with standard Prisma `course.findUnique` / `course.update` calls since `enrolled` is in `schema.prisma`. |
