# REST API Reference — NexLearn AI

> **Document Scope:** Complete inventory of all 37 Next.js Route Handlers under `src/app/api/**`, verified directly against source files including auth requirements, rate limits, request schemas, and HTTP status codes.

---

## Conventions

- **Authentication:** Protected endpoints verify identity via `getServerSession(authOptions)` (NextAuth HttpOnly JWT cookie). Unauthenticated calls return `401 {"error": "Unauthorized"}`.
- **Rate Limiting (`src/lib/ratelimit.ts`):** When exceeded, returns `429` with `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset` headers.

---

## 1. Authentication & Account Verification (`/api/auth/*`)

| Endpoint | Method | Auth | Rate Limit | Request Body | Success Response | Error Codes |
|---|---|---|---|---|---|---|
| `/api/auth/[...nextauth]` | `GET`, `POST` | NextAuth | None | Credentials / OAuth / `verify-account` / `google-2fa` | Session / Redirect / Token | `401` |
| `/api/auth/register` | `POST` | Public | None *(Gap noted)* | `{ name, email, password, learningGoal? }` (`registerSchema`) | `201`: `{ message, userId, email, bypassToken }` | `400`, `409`, `500` |
| `/api/auth/verify-account` | `POST` | Public | None | `{ email, otp }` | `200`: `{ message, userId, bypassToken }` (`vtk_...`) | `400`, `404`, `500` |
| `/api/auth/google-2fa-verify` | `POST` | Public | None | `{ email, otp }` | `200`: `{ userId, bypassToken, verified: true }` (`btk_...`) | `400`, `500` |
| `/api/auth/send-otp` | `POST` | Public | None *(Gap noted)* | `{ email }` | `200`: `{ message }` (anti-enumeration response when email missing) | `400`, `500` |
| `/api/auth/reset-password` | `POST` | Public | None | `{ email, otp, newPassword }` (strict symbol+upper+lower+digit regex) | `200`: `{ message: "Password reset successfully." }` | `400`, `500` |

---

## 2. Courses & Curriculum (`/api/courses/*`)

### `POST /api/courses/generate`
- **Auth:** Session required (`401`).
- **Rate Limit:** `courseGen` — **5 requests / 10 minutes** per `userId` (`429`).
- **Body:** `{ topic (<=200 chars), level ('Beginner'|'Intermediate'|'Advanced'), goal, hoursPerDay (1..12), duration (<=50 chars) }`
- **Behavior:** Calls `generateCourse()` via 3-tier AI cascade and returns a preview **without** persisting to DB.
- **Response:** `200`: `{ course, coursePreview }` | `400` | `429` | `500`.

### `POST /api/courses` & `GET /api/courses`
- **Auth:** Session required (`401`).
- **`GET` Response:** `200`: `{ courses }` (user's courses ordered by `createdAt desc`, modules ordered by `orderIndex asc`).
- **`POST` Body:** `{ topic, level, goal, hoursPerDay?, duration?, enrolled?, preGeneratedCourse? }`
- **Behavior:** Creates `Course` + nested `Module` rows, triggers fire-and-forget `enrichModuleNotes()` on Module 1 if `<550` words or missing `---page---`, and creates a `Notification`.
- **Response:** `201`: `{ course }` | `400` | `500`.

### `GET / PATCH / DELETE /api/courses/[id]`
- **Auth:** Session + `userId` ownership (`401`, `404`).
- **`GET` Response:** `200`: `{ course: { ...course, enrolled, userName }, allQuizzesTaken, finalGrade }`.
- **`PATCH` Body:** `{ enrolled: boolean }` -> `200`: `{ success: true }`.
- **`DELETE` Response:** `200`: `{ success: true, message }`.

---

## 3. Learning Modules, Enrichment, Mindmap, Audio, Quiz & Flashcards

All endpoints under `/api/courses/[id]/modules/[moduleId]/*` enforce `Session` + `course.userId === session.user.id`.

| Endpoint | Method | Sequential Lock? | Request / Query | Response & Side Effects |
|---|---|---|---|---|
| `/api/courses/[id]/modules/[moduleId]` | `GET` | Yes (`403 isLocked` if prev module incomplete) | — | Returns `{ module }`; triggers background `enrichModuleNotes` (`<550` words) or `expandModuleSections` (`<50` words) |
| `/api/courses/[id]/modules/[moduleId]` | `PUT` | No (ownership checked) | `{ completed: boolean }` | Marks module completed, updates `Course.completed` if all modules done, awards `First Spark` achievement -> `{ success, unlockedAchievements }` |
| `/api/courses/[id]/modules/[moduleId]/enrich` | `POST` | No (ownership checked) | `{ expandSectionsOnly?: boolean }` | Synchronously runs `expandModuleSections` or `enrichModuleNotes` and updates DB -> `{ success, message, module }` |
| `/api/courses/[id]/modules/[moduleId]/mindmap` | `POST` | No (ownership checked) | `{ forceRegenerate?: boolean }` | Returns cached `Module.mindmap` or generates 4-level JSON mindmap via `generateMindmap()` -> `{ mindmap }` |
| `/api/courses/[id]/modules/[moduleId]/audio-summary` | `POST`, `GET` | No (ownership checked) | `POST` body `{ persona }` / `GET ?persona=elena` | Generates 250–350 word TTS script via `generateAudioBriefing()` -> `{ success, briefing, persona }` |
| `/api/courses/[id]/modules/[moduleId]/quiz` | `GET` | Yes (`403` if prev incomplete OR current module not completed) | — | Lazily generates 10 MCQs if missing, returns `{ quiz, lastResult?, moduleTitle, courseTitle }` |
| `/api/courses/[id]/modules/[moduleId]/quiz` | `POST` | Yes (`403` same as GET) | `{ answers: number[], timeTaken: number }` | Grades quiz, creates `QuizAttempt` & `StudySession`, evaluates `Quiz Initiate`, `Flawless`, `Course Conqueror` -> `{ score, total, percentage, results, attemptId, unlockedAchievements }` |
| `/api/courses/[id]/modules/[moduleId]/flashcards` | `GET` | Yes (`403` if prev module incomplete) | — | Returns `{ flashcards }` with user's `FlashcardReview` records |
| `/api/courses/[id]/modules/[moduleId]/flashcards` | `POST` | No (ownership checked) | — | Returns existing cards or generates 8–10 flashcards via AI in `$transaction` -> `{ flashcards, generated: true }` |
| `/api/courses/[id]/modules/[moduleId]/flashcards/review` | `POST` | No (ownership checked) | `{ flashcardId, quality (0..3) }` | Updates SM-2 `FlashcardReview` -> `{ success, nextReviewDate, interval }` |

---

## 4. AI Mentor & Media (`/api/ai/*`, `/api/videos/*`)

### `POST /api/ai/chat`
- **Auth:** Session required (`401`).
- **Rate Limit:** `aiChat` — **30 requests / 1 minute** per `userId` (`429`).
- **Validation (`aiChatSchema`):** `{ message (1..2000), moduleId?, courseId?, currentPage?, history (max 20) }`.
- **Response:** `200` `text/event-stream` (`data: {"content":"..."}\n\n` ... `data: [DONE]\n\n`) using Groq streaming with failover to `callAiWithFallback` chunked SSE.

### `GET /api/videos/search?q=<query>`
- **Auth:** Public (`400` if `q` missing).
- **Response:** `200`: `{ videos }` (top 6 YouTube results via `yt-search` with `videoId`, `title`, `description`, `thumbnail`, `timestamp`, `author`).

---

## 5. User Telemetry, Flashcards, Bookmarks, Notifications & Profile (`/api/user/*`, `/api/reports`)

| Endpoint | Method | Auth | Request / Query | Response |
|---|---|---|---|---|
| `/api/user/stats` | `GET` | Session | — | Syncs achievements; returns `{ stats, weeklyStudy, dailyTarget, resumeLesson, recentActivities, achievements, recommendations, recentCourses, heatMapData }` |
| `/api/user/stats/email` | `POST` | Session | `{ pdfBase64? }` | Emails analytics scorecard + optional PDF attachment via Brevo -> `{ message }` |
| `/api/reports` | `GET` | Session | `?range=7d\|30d\|all` | `{ quizTrends, courseCompletion, weeklyStudyTime, totalStudyMinutes, accuracy, weakAreas, courseScores, totalQuizzes, passedQuizzes, range }` |
| `/api/user/activity-calendar` | `GET` | Session | `?year=current\|YYYY` | `{ success, availableYears, totalContributions, activeDaysCount, currentStreak, longestStreak, peakDay, days }` |
| `/api/user/study-session` | `POST` | Session | `{ duration (clamped 1..120) }` | Consolidates into session from last 15 mins or creates new `StudySession` -> `{ success: true }` |
| `/api/user/achievements` | `GET` | Session | — | Runs `syncUserAchievements` -> `{ achievements (with progress), metrics }` |
| `/api/user/flashcards` | `GET` | Session | — | Returns `{ stats (totalCards, dueCount, masteredCount, learningCount, dueTomorrowCount, dueThisWeekCount, retentionRate), courses, dueFlashcards }` |
| `/api/user/flashcards` | `POST` | Session | `{ flashcardId, quality (0..3) }` (`flashcardReviewSchema`) | Verifies ownership, computes SM-2, upserts `FlashcardReview` -> `{ success, nextReviewDate, interval, repetitions, status }` |
| `/api/user/bookmarks` | `GET`, `POST`, `DELETE` | Session | `POST/DELETE`: `{ moduleId }` | Lists (`GET`), upserts (`201` `POST`), or deletes (`DELETE`) user module bookmarks |
| `/api/user/notifications` | `GET`, `PUT`, `DELETE` | Session | `PUT`: `{ id?, readAll?, read? }`; `DELETE`: `?id=&deleteAll=` | Lists (seeds 3 welcome notifications if empty), marks read, or deletes notifications |
| `/api/user/search` | `GET` | Session | `?q=<query>` | Command palette search across static navigation actions, user `Course` titles, and `Module` titles/descriptions |
| `/api/user/profile` | `GET`, `PUT` | Session | `PUT`: `{ name, learningGoal, avatar, dob, gender, bio, country, state, city, educationLevel }` | Returns profile + skill radar + timeline (`GET`) or updates profile (`PUT`) |
| `/api/user/settings` | `GET`, `PUT` | Session | `PUT`: settings JSON | Returns default settings + verification/2FA flags (`GET`) or echoes saved status (`PUT`) *(not persisted to DB)* |
| `/api/user/security` | `GET`, `POST`, `DELETE` | Session | `POST`: `{ action: 'changePassword'\|'sendVerification'\|'confirmVerification'\|'enable2FA'\|'verify2FA'\|'disable2FA'\|'confirmDisable2FA', ... }`; `DELETE`: `{ confirmation: 'DELETE', password? }` | Manages password change, account verification OTP, 2FA toggle OTP, and step-up authenticated account deletion |
| `/api/user/email/request-change` | `POST` | Session | `{ newEmail }` | Blocks Google-only accounts (`403`), sends 6-digit OTP to current email storing `"otp\|newEmail"` in `PasswordResetToken` |
| `/api/user/email/verify-change` | `POST` | Session | `{ otp }` | Validates OTP prefix, updates `User.email`, creates security notification |
| `/api/user/certificate/email` | `POST` | Session | `{ courseId, pdfBase64? }` | Verifies completed owned course, sends certificate email + PDF attachment via Brevo |

---

## 6. Public Discovery & Verification Registry (`/api/public/*`)

| Endpoint | Method | Auth | Request / Query | Response |
|---|---|---|---|---|
| `/api/public/courses` | `GET` | Public | `?category=&difficulty=&search=&sort=popular\|rating\|modules` | Merges `isPublic=true` DB courses (limit 50) + 6 curated masterclasses -> `{ courses, total, categories }` |
| `/api/public/courses/[id]` | `GET` | Public (optional session) | — | Returns public course syllabus + `{ viewer: { isAuthenticated, isOwner, isEnrolled } }` (`404` if private/missing) |
| `/api/public/courses/[id]` | `POST` | Session (`401`) | — | Deep-clones public course (modules, quizzes, questions, flashcards) into caller's library -> `{ success: true, courseId }` |
| `/api/public/certificate/[id]` | `GET` | Public | Path param `id` (`course.id`, `NXL-` prefix, or `certificateId`) | `200`: `{ valid: true, certificate }` if `course.completed === true`, else `404`: `{ valid: false, error }` |
