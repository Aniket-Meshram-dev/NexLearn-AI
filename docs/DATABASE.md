# Database Architecture & Schema Documentation — NexLearn AI

> **Document Scope:** Complete Entity-Relationship Diagram (ERD), Prisma model specifications, indexing strategy, cascade rules, and query-pattern analysis derived directly from `prisma/schema.prisma`.

---

## 1. Database Configuration

- **Engine:** PostgreSQL (hosted on **Neon Serverless PostgreSQL**).
- **ORM:** Prisma `^5.14.0` (`src/lib/prisma.ts` global singleton to prevent connection leaks during Next.js HMR).
- **Dual Connection Strings (`prisma/schema.prisma`):**
  - `DATABASE_URL` (`url`): Neon PgBouncer pooled connection string for runtime serverless queries.
  - `DIRECT_DATABASE_URL` (`directUrl`): Direct unpooled TCP endpoint required by `prisma db push` and `prisma migrate dev`.

---

## 2. Entity-Relationship Diagram (ERD)

```mermaid
erDiagram
    User ||--o{ Account : "has"
    User ||--o{ Session : "has"
    User ||--o{ Course : "owns"
    User ||--o{ QuizAttempt : "submits"
    User ||--o{ UserAchievement : "earns"
    User ||--o{ Bookmark : "saves"
    User ||--o{ Notification : "receives"
    User ||--o{ StudySession : "logs"
    User ||--o{ FlashcardReview : "reviews"

    Course ||--o{ Module : "contains"
    Module ||--o| Quiz : "has"
    Module ||--o{ Bookmark : "bookmarked_in"
    Module ||--o{ Flashcard : "generates"

    Quiz ||--o{ Question : "contains"
    Quiz ||--o{ QuizAttempt : "evaluated_by"

    Achievement ||--o{ UserAchievement : "awarded_via"
    Flashcard ||--o{ FlashcardReview : "tracked_by"

    User {
        string id PK
        string email UK
        string name
        string password
        boolean isVerified
        boolean hasSkippedVerification
        boolean twoFactorEnabled
        string twoFactorCode
        string twoFactorSecret
        datetime twoFactorExpires
    }

    Course {
        string id PK
        string userId FK
        string title
        string topic
        string level
        string goal
        int hoursPerDay
        string duration
        boolean enrolled
        boolean completed
        boolean isPublic
        string grade
        float masteryPercentage
        string certificateId UK
    }

    Module {
        string id PK
        string courseId FK
        string title
        string difficulty
        string notes
        string examples
        string summary
        string exercises
        string mindmap
        int orderIndex
        boolean completed
    }

    Quiz {
        string id PK
        string moduleId FK
    }

    Question {
        string id PK
        string quizId FK
        string text
        string options
        int correctAnswer
        string explanation
    }

    QuizAttempt {
        string id PK
        string userId FK
        string quizId FK
        int score
        int totalQuestions
        string answers
        int timeTaken
    }

    Flashcard {
        string id PK
        string moduleId FK
        string question
        string answer
    }

    FlashcardReview {
        string id PK
        string userId FK
        string flashcardId FK
        int interval
        float easeFactor
        int repetitions
        datetime dueDate
        datetime lastReviewed
        string status
    }

    Achievement {
        string id PK
        string title UK
        string category
        string icon
    }

    UserAchievement {
        string id PK
        string userId FK
        string achievementId FK
        datetime earnedAt
    }

    Bookmark {
        string id PK
        string userId FK
        string moduleId FK
    }

    Notification {
        string id PK
        string userId FK
        string title
        string type
        boolean read
    }

    StudySession {
        string id PK
        string userId FK
        int duration
        datetime date
    }

    VerificationToken {
        string identifier
        string token UK
        datetime expires
    }

    PasswordResetToken {
        string id PK
        string email
        string otp
        datetime expiresAt
        boolean used
    }
```

---

## 3. Model-by-Model Specification

### 3.1 Identity & Authentication Models

| Model | Purpose | Unique Constraints & Indexes | Cascade Behavior |
|---|---|---|---|
| `User` | Core learner identity, profile metadata (`dob`, `gender`, `bio`, `country`, `state`, `city`, `educationLevel`), verification & 2FA state | `id` (`@id @default(cuid())`), `email` (`@unique`) | Parent of `Account`, `Session`, `Course`, `QuizAttempt`, `UserAchievement`, `Bookmark`, `Notification`, `StudySession`, `FlashcardReview` |
| `Account` | NextAuth OAuth provider linkages (e.g., Google OAuth tokens) | `@@unique([provider, providerAccountId])` | `onDelete: Cascade` on `User` |
| `Session` | NextAuth DB session model (present for PrismaAdapter compatibility; runtime uses JWT strategy) | `sessionToken` (`@unique`) | `onDelete: Cascade` on `User` |
| `VerificationToken` | Standard NextAuth email verification token table | `token` (`@unique`), `@@unique([identifier, token])` | Standalone |
| `PasswordResetToken` | 6-digit OTP records for password reset AND email-change verification (`"123456\|new@email.com"`) | `@@index([email])` | Standalone |

### 3.2 Curriculum & Assessment Models

| Model | Purpose | Key Columns & Types | Constraints & Indexes | Cascade |
|---|---|---|---|---|
| `Course` | Top-level generated/enrolled course & graduation credential metadata | `title`, `description`, `topic`, `level`, `goal`, `hoursPerDay` (default `1`), `duration`, `roadmap` (`@db.Text`), `completed` (`false`), `enrolled` (`false`), `isPublic` (`true`), `grade`, `masteryPercentage` (`Float?`), `certificateId` (`@unique`) | `@@index([userId])`, `@@index([userId, enrolled])`, `@@index([userId, completed])` | `onDelete: Cascade` on `User` |
| `Module` | Ordered unit within a course containing 2-page notes, code examples, summary, exercises, and mindmap JSON | `subtopics`, `notes`, `examples`, `summary`, `exercises`, `mindmap` (all `@db.Text`), `orderIndex` (default `0`), `completed` (`false`) | `@@index([courseId])`, `@@index([courseId, completed])` | `onDelete: Cascade` on `Course` |
| `Quiz` | 1-to-1 assessment entity attached to a module | `moduleId` (`@unique`) | `moduleId` (`@unique`) | `onDelete: Cascade` on `Module` |
| `Question` | Multiple-choice question inside a quiz | `text`, `options` (`@db.Text` JSON array), `correctAnswer` (`Int` 0-based index), `explanation` (`@db.Text`) | `@@index([quizId])` | `onDelete: Cascade` on `Quiz` |
| `QuizAttempt` | Historical graded quiz submission | `score`, `totalQuestions`, `answers` (`@db.Text` JSON array), `timeTaken` (seconds, default `0`), `createdAt` | `@@index([userId])`, `@@index([quizId])`, `@@index([userId, createdAt])` | `onDelete: Cascade` on `User` & `Quiz` |

### 3.3 Retention, Gamification & Telemetry Models

| Model | Purpose | Key Columns | Constraints & Indexes | Cascade |
|---|---|---|---|---|
| `Flashcard` | Module Q&A card generated by AI | `question` (`@db.Text`), `answer` (`@db.Text`), `moduleId` | `@@index([moduleId])` | `onDelete: Cascade` on `Module` |
| `FlashcardReview` | Per-user SM-2 scheduling state | `interval` (`0`), `easeFactor` (`2.5`), `repetitions` (`0`), `dueDate`, `lastReviewed`, `status` (`"learning"` / `"review"` / `"relearning"`) | `@@unique([userId, flashcardId])`, `@@index([userId])`, `@@index([flashcardId])` | `onDelete: Cascade` on `User` & `Flashcard` |
| `Achievement` | Canonical achievement catalog (20 seeded milestones) | `title` (`@unique`), `description`, `icon`, `category` | `title` (`@unique`) | Parent of `UserAchievement` |
| `UserAchievement` | Unlocked milestone join record | `earnedAt`, `userId`, `achievementId` | `@@unique([userId, achievementId])` | `onDelete: Cascade` on `User` & `Achievement` |
| `Bookmark` | User-saved module reference | `userId`, `moduleId`, `createdAt` | `@@unique([userId, moduleId])` | `onDelete: Cascade` on `User` & `Module` |
| `Notification` | In-app notification feed | `title`, `message`, `type` (`"info"`), `read` (`false`), `createdAt` | `@@index([userId])` | `onDelete: Cascade` on `User` |
| `StudySession` | Logged study duration blocks (consolidated within 15-min windows) | `duration` (minutes), `date` | `@@index([userId])`, `@@index([userId, date])` | `onDelete: Cascade` on `User` |

---

## 4. Query Patterns & Design Rationale

1. **Composite Dashboard & Analytics Indexes:**
   - `Course`: `@@index([userId, enrolled])` and `@@index([userId, completed])` accelerate `/api/user/stats` and `/api/courses` filtering without scanning all courses.
   - `Module`: `@@index([courseId, completed])` optimizes sequential lock verification (`currentIndex > 0 && !courseModules[currentIndex - 1].completed`).
   - `StudySession` (`@@index([userId, date])`) and `QuizAttempt` (`@@index([userId, createdAt])`) speed up 7-day, 30-day, and 365-day activity calendar queries (`/api/reports`, `/api/user/activity-calendar`).

2. **Idempotent Join-Table Uniqueness:**
   - `@@unique([userId, flashcardId])` on `FlashcardReview`, `@@unique([userId, achievementId])` on `UserAchievement`, and `@@unique([userId, moduleId])` on `Bookmark` allow safe Prisma `upsert()` operations without race-condition duplicates.

3. **JSON-in-Text vs. Normalized Subtables (`@db.Text`):**
   - `Module.subtopics`, `Module.mindmap`, `Question.options`, and `QuizAttempt.answers` are stored as serialized strings in `@db.Text` rather than separate relational tables.
   - **Trade-off:** Eliminates extra `JOIN`s when rendering a complete module or mindmap in one query, at the cost of not being able to filter inside individual mindmap nodes via SQL `WHERE` clauses.

4. **Known Schema / Implementation Notes Observed in Code:**
   - `src/app/api/courses/[id]/route.ts` and `src/app/api/user/stats/route.ts` still contain a parameterized `$queryRawUnsafe` / `$executeRawUnsafe` fallback for `Course.enrolled` (a leftover hotpatch from a Windows `EPERM` Prisma Client regeneration issue, even though `enrolled` is now present in `schema.prisma`).
   - `Achievement` titles in `src/app/api/auth/register/route.ts` (20 legacy titles like `First Steps`, `Quiz Rookie`) differ from `src/lib/achievements.ts` (20 canonical titles like `First Spark`, `Quiz Initiate`). `syncUserAchievements` queries using `canonicalTitles` so dashboard stats remain consistent, while the legacy rows stay unused in `Achievement`.
