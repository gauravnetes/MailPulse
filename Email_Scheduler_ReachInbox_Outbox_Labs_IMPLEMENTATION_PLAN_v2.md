# ReachInbox Fullstack Email Job Scheduler: Implementation Plan (v2)

Target: Outbox Labs SDE Intern assignment (48-hour window).
Principle: every requirement in the PDF is a P0 deliverable. Anything the Figma shows that the PDF doesn't require is P1/P2 and only built after P0 is demoable.

> v2 incorporates seven engineering refinements (processing lease, split rate limits, configurable window, precise idempotency wording, atomic Slack dedupe, auth and data isolation, safe DB-to-queue handoff) and a reordered build sequence. A change summary is at the end (section 12).
>
> **v3 pre-implementation corrections (four issues):** attempts increment moved to just before SMTP (not at claim); explicit SMTP-failure lease-release lifecycle defined; reconciler given explicit BullMQ failed-job handling with `lockDuration`/`stalledInterval`/`maxStalledCount` env vars; addBulk partial-failure wording corrected to "all rows without confirmed enqueue completion remain eligible, including rows whose jobs may already exist in Redis".

---

## 1. Scope

### P0: required by the assignment (graded)

| # | Requirement | Where it lives |
|---|---|---|
| B1 | Accept schedule requests via API | `POST /api/campaigns` |
| B2 | Store in relational DB | MySQL 8 + Prisma |
| B3 | BullMQ delayed jobs, no cron | `email-send` queue |
| B4 | Multiple senders via Ethereal SMTP | `senders` table + Nodemailer |
| B5 | Sent/scheduled emails searchable in Elasticsearch | `emails` index + `GET /api/emails/search` (always filtered by `userId`) |
| B6 | Live BullMQ dashboard | Bull Board at `/admin/queues` |
| B7 | Survives restarts, no loss, no duplicates | Redis AOF + DB source of truth + processing lease + reconcile (boot and ongoing) + atomic claim |
| B8 | Configurable worker concurrency | `WORKER_CONCURRENCY` |
| B9 | Minimum delay between sends | `MIN_DELAY_BETWEEN_EMAILS_MS` (Redis gate) |
| B10 | Hourly rate limit, multi-worker safe, jobs never dropped | Redis Lua gate with independent sender and campaign counters, reschedule to next window |
| B11 | Slack OAuth + live message on rate-limit hit, connect/disconnect safe | `/api/slack/*` + notifier (atomic dedupe) |
| B12 | Behaviour defined for 1000+ emails and limit exceeded | Load test script + README section |
| B13 | Idempotency: same email never sent twice (within the guarantees in section 3) | `jobId = emailId`, atomic claim with lease, `Idempotency-Key` |
| F1 | Real Google OAuth login, redirect to dashboard, header with name/email/avatar, logout | Backend-driven OAuth + cookie session |
| F2 | Dashboard: Scheduled and Sent tabs, Compose button | Sidebar layout from Figma |
| F3 | Compose: subject, body, CSV/text upload with detected count, start time, delay, hourly limit, Schedule | Compose page |
| F4 | Scheduled table: email, subject, scheduled time, status, loading + empty states | Scheduled page |
| F5 | Sent table: email, subject, sent time, status (sent/failed), loading + empty states | Sent page |
| F6 | Clean structure, reusable components, DRY, typed API, toasts/errors | See section 6 |
| S1 | README, private repo, access for `Mitrajit` and `Yadav036`, demo video <= 5 min, ClickUp form | Section 10 |

### P1: in the Figma, cheap, build after P0 is green
- Email detail view (click a row, as in the Figma screen with the message body).
- Search bar wired to the Elasticsearch endpoint (this also makes B5 visible in the UI).
- Refresh button, sidebar counts (Scheduled 12 / Sent 785 in the Figma).
- Recipient chips with "+N" overflow in the To field.

### P2: only if time remains
- Attachments (paperclip icon and thumbnails in the Figma).
- Star toggle and filter button.
- Email/password login form from the login screen.

---

## 2. Decisions and rationale

| Decision | Choice | Why |
|---|---|---|
| Repo shape | Monorepo: `backend/`, `frontend/`, root `docker-compose.yml` | One clone, one README, reviewers run everything from one place. |
| Database | **MySQL 8** | Allowed by the PDF and matches the role's stated stack. Nothing in the design needs Postgres-only features. |
| ORM | **Prisma** | Typed models, fast migrations, less boilerplate in a 48h window. Atomic claim and lease updates use `$executeRaw` where Prisma can't express them. |
| Frontend | **React + Vite + TypeScript + Tailwind** (not Next.js) | The app is an authenticated SPA. SSR adds nothing, and Vite keeps setup minimal. |
| Data fetching | TanStack Query + axios | Gives loading, error and refetch states for free, which the PDF explicitly grades. |
| Auth | **Backend-driven Google OAuth** (`google-auth-library`) + signed httpOnly cookie | Real OAuth, no tokens in `localStorage`. The same pattern (with `state` validation) is reused for Slack. |
| Scheduling | **One BullMQ delayed job per recipient**, `jobId = emailId` | Delay is native to BullMQ, jobs live in Redis, and a fixed jobId blocks duplicate enqueues. |
| Spacing | `scheduledAt = startTime + i * delay` computed at enqueue | Makes the "Delay between 2 emails" field in the Figma real and visible in the Scheduled table. |
| Rate limiting | **Custom atomic Redis Lua gate**, not the BullMQ limiter | The BullMQ limiter is queue-wide. The PDF needs per-sender limits, shared across workers and instances. |
| Rate-limit scopes | **Two independent limits**: sender-level (shared capacity) and campaign-level (per-campaign cap) | A single shared counter checked against whichever campaign's limit the job carries gives an inconsistent quota. Separate counters give each field a clear meaning. |
| Rate-limit window | `RATE_LIMIT_WINDOW_MS` (default 3,600,000; test value 10,000) | One configured window drives the Lua script, counter keys, reschedule maths, Slack dedupe key and the load test. |
| Crash recovery | **Processing lease** (`processingLeaseUntil`) on the claim | A plain `scheduled -> processing` claim strands an email if the worker dies. A lease lets BullMQ's stalled-job retry actually reclaim it. |
| Overflow behaviour | Gate returns "retry at T"; worker calls `job.moveToDelayed(T)` and throws `DelayedError` | Job is never failed or dropped, and the delay does not consume a retry attempt. |
| DB-to-queue handoff | DB is source of truth, fixed job IDs, `enqueuedAt` marker, retryable enqueue, reconcile | Avoids a full transactional outbox in a 48h window while still closing the commit-then-crash gap. |
| Search sync | Direct index calls after DB writes, plus a `reindex` script | DB is the source of truth. A second queue just for indexing is over-engineering here. |
| Slack | OAuth v2 with `incoming-webhook` scope; webhook URL stored encrypted per user | Simplest real OAuth flow that produces a verifiable message in a channel the user picked. |
| Slack UI placement | "Connect Slack" in the account dropdown | The Figma has no Slack screen. This adds the least visual deviation. |
| Login screen | Google button only; email/password form omitted | The PDF requires real Google OAuth only. A dead form would be misleading. It is noted as a deviation in the README. |
| Worker process | Separate entry point (`npm run worker`) from the API | Proves restart survival and multi-instance safety, and makes the demo clearer. |

---

## 3. Architecture

```
React SPA (Vite)
   |  cookie session (httpOnly, SameSite) + CSRF header
   v
Express API ------------------> MySQL (users, senders, campaigns, emails, slack_integrations)
   |  enqueue delayed jobs  \---> Elasticsearch (emails index, userId on every doc)
   v
Redis (AOF on) <----- BullMQ workers (N processes x WORKER_CONCURRENCY)
   ^                         |
   |  Lua gate (sender +     +--> Ethereal SMTP (Nodemailer)
   |  campaign + min delay)  +--> Slack webhook (on sender limit hit, SET NX dedupe)
   +-- Bull Board at /admin/queues
```

### Core flow
1. `POST /api/campaigns` validates the payload, checks the sender belongs to the user, then inserts a `campaign` and N `email` rows (status `scheduled`, `scheduledAt` computed, `enqueuedAt = null`) in one transaction.
2. After commit, the API enqueues with `queue.addBulk()` in chunks of 500 (`jobId = email.id`, `delay = scheduledAt - now`). Each chunk is retried with backoff. After a chunk succeeds, those rows get `enqueuedAt = now`. A chunk that still fails is logged and left with `enqueuedAt = null` for the reconciler (see "DB-to-queue handoff"). The API then bulk-indexes the rows into Elasticsearch (best effort, repaired by `reindex`).
3. A worker picks up a job when its delay expires:
   1. **Claim with lease** (atomic, DB time used throughout):
      ```sql
      UPDATE emails
      SET status = 'processing',
          claimToken = :token,
          processingStartedAt = NOW(3),
          processingLeaseUntil = NOW(3) + INTERVAL :leaseSeconds SECOND
      WHERE id = :id
        AND (status = 'scheduled'
             OR (status = 'processing' AND processingLeaseUntil < NOW(3)));
      ```
      > **Issue 1 fix — `attempts` NOT incremented here.** `attempts` counts SMTP attempts only. Incrementing at claim would inflate the count on every rate-gate rejection (no SMTP ever made), making the field meaningless. The counter is incremented in step 3, immediately before the SMTP call.

      If 0 rows are affected, another healthy worker holds the lease or the email is already finished, so skip. If the row was `processing` with an expired lease, the previous worker is presumed dead and this worker takes over. `claimToken` is a fresh random value per claim.
   2. **Gate:** call the Lua script with sender, campaign, sender limit, campaign limit, min delay and window. It checks three conditions (see "Rate limiting"). **Allowed:** continue to step 3. **Denied:** release the processing lease (`UPDATE emails SET status='scheduled', claimToken=NULL, processingLeaseUntil=NULL WHERE id=? AND claimToken=?`), call `job.moveToDelayed(retryAt)`, throw `DelayedError`. **This path does not increment `attempts`** — a rate-limit deferral is not an SMTP attempt. If the denial reason was the sender limit, fire the Slack notification (non-blocking, deduped).
   3. **Increment `attempts`, then send (Issue 1 fix):** immediately before initiating the SMTP call, run:
      ```sql
      UPDATE emails SET attempts = attempts + 1 WHERE id = ? AND claimToken = ?
      ```
      This is the **only place `attempts` is ever written** — it reflects true SMTP attempts. Then send through the sender's Ethereal transport, with an SMTP timeout comfortably shorter than the lease. While the send is in flight a heartbeat extends the lease every `lease/3` (`UPDATE ... SET processingLeaseUntil = ... WHERE id=? AND claimToken=?`), so a slow but healthy worker is never mistaken for a dead one.
   4. **SMTP result handling (Issue 2 fix — explicit retry lifecycle):**
      - **Success:** `UPDATE emails SET status='sent', sentAt=?, messageId=?, previewUrl=? WHERE id=? AND claimToken=?`. If the token no longer matches (lease was lost and another worker reclaimed it), the stale worker discards its result and logs. Update the ES document afterwards.
      - **SMTP failure, retries remaining:** release the processing lease before BullMQ retries — otherwise the next worker cannot claim it (the lease is still valid and would block the atomic claim):
        ```sql
        UPDATE emails SET status='scheduled', claimToken=NULL, processingLeaseUntil=NULL
        WHERE id=? AND claimToken=?
        ```
        Guarded by `claimToken` so a stale worker cannot overwrite a healthy owner. After release, re-throw the error so BullMQ's exponential backoff fires normally.
      - **SMTP failure, all retries exhausted:** do **not** release the lease. Mark permanently failed:
        ```sql
        UPDATE emails SET status='failed', error=? WHERE id=? AND claimToken=?
        ```

      **Event → DB transition summary:**
      | Event | `attempts` | DB transition |
      |---|---|---|
      | Rate-gate denial | unchanged | `processing → scheduled` (lease released), `moveToDelayed` |
      | SMTP failure, retry remaining | +1 (before attempt) | `processing → scheduled` (lease released), BullMQ backoff |
      | SMTP failure, final attempt | +1 (before attempt) | `processing → failed` |
      | SMTP success | +1 (before attempt) | `processing → sent` |

### Persistence on restart
- Redis runs with `appendonly yes` and a named volume, so delayed jobs survive a Redis restart.
- Server and worker restarts lose nothing because jobs are in Redis, not in process memory.
- Graceful shutdown (`SIGTERM`): `worker.close()` waits for in-flight jobs.
- **Crashed worker (no restart needed):** the DB row stays `processing` with a lease. BullMQ's stalled-job detection returns the job to the queue (governed by `lockDuration`, `stalledInterval`, and `maxStalledCount` — all configurable via env, see section 7), and a surviving worker picks it up once the lease has expired. Set `PROCESSING_LEASE_MS` so the lease expires at approximately the same time BullMQ's stall window elapses. If a job is moved to the BullMQ `failed` set because it exceeded `maxStalledCount` (default is 1), the MySQL row is **not** automatically marked `failed`; the reconciler handles this explicitly (see below).
- **Reconcile (Issue 3 fix — explicit BullMQ failed-job handling):**
  - On boot: every `scheduled` row without a matching BullMQ job is re-enqueued (covers a wiped Redis), and every `processing` row with an expired lease and no live job is reset to `scheduled` and re-enqueued.
  - While running: a lightweight in-process loop (a plain `setTimeout` chain, not a cron library, so it respects the no-cron rule and is stated as such in the README) re-enqueues rows with `enqueuedAt IS NULL` older than a grace period and expired-lease `processing` rows. It is safe to run repeatedly because `jobId` is fixed and the claim is atomic.
  - **BullMQ failed-job recovery:** when an expired-lease `processing` row is detected, the reconciler checks the BullMQ job state before acting:
    - **No job exists:** call `queue.add()` with the fixed job ID as normal.
    - **Job is active / waiting / delayed:** another worker instance is handling it — do nothing.
    - **Job is in BullMQ's failed set:** do **not** blindly delete and recreate. Prefer `job.retry()` to recover the existing job through BullMQ's own mechanism. Only replace the job after confirming MySQL state and queue ownership, and only after removing the failed job first (BullMQ's custom-ID guard prevents adding a new job while the failed one still exists in Redis with the same ID).
  - Configure and document in env: `BULLMQ_LOCK_DURATION_MS`, `BULLMQ_STALLED_INTERVAL_MS`, `BULLMQ_MAX_STALLED_COUNT`. Coordinate these with `PROCESSING_LEASE_MS` so stall detection and lease expiry fire in the same time window. Add an explicit test (see section 9, test 5b).

### DB-to-queue handoff
Failure window: MySQL commits, then the API dies (or Redis errors) before every job is added. Handling, without building a full outbox:
- Rows are committed with `enqueuedAt = null` and stamped only after BullMQ confirms the chunk.
- Enqueue is retried with backoff. A failed `addBulk()` call must not be assumed to mean no jobs were added — with Redis-backed bulk additions, some jobs in the chunk may already exist in Redis before a connection failure returns to the API. Therefore: **all rows without confirmed enqueue completion (`enqueuedAt = NULL`) remain eligible for reconciliation, including rows whose jobs may already exist in Redis.**
- The reconciler (boot and ongoing loop) re-enqueues unstamped rows using the same deterministic `jobId = emailId`. If the job already exists in Redis, BullMQ's custom-ID deduplication silently ignores the duplicate `add`; if it does not exist, it is created. This is safe in both cases.
- **Important (Issue 4 fix):** do not configure `removeOnComplete` or `removeOnFail` without accounting for ID deduplication. BullMQ only recognises an existing ID while the job remains in the queue; removing completed or failed jobs too aggressively eliminates the deduplication guard and allows a reconciler re-add to create a genuine duplicate send.
- This is explicitly tested (section 9, test 9).

### Idempotency and delivery guarantees
Three protection layers:
1. Fixed `jobId` means the same email cannot be enqueued twice.
2. The DB atomic claim (with lease and token) means only one worker can actively process it.
3. Optional `Idempotency-Key` header on `POST /api/campaigns`, unique per user, so a double-click or retry doesn't create two campaigns. Reusing a key with a different payload returns `409`.

What we can and cannot claim:

| Scenario | Protection |
|---|---|
| User double-clicks Schedule | `Idempotency-Key` |
| Same email job gets enqueued twice | Fixed job ID and database checks |
| Two workers attempt the same email | Atomic claim with lease and token |
| API or worker restarts while the job is waiting | Redis persistence and reconciliation |
| Worker dies mid-send, before SMTP accepts | Lease expires, job reclaimed and sent once |
| Crash after SMTP acceptance but before the DB update | **Unavoidable ambiguous delivery window** (see below) |

SMTP acceptance and the MySQL update are two separate operations with no shared atomic transaction, and BullMQ cannot provide exactly-once delivery to an external SMTP service. If a worker crashes after SMTP accepts and before the row is marked `sent`, the retry can send the email again. We therefore do **not** advertise exactly-once SMTP delivery. The system provides at-least-once delivery with duplicate suppression in every normal scheduling and restart scenario. This limitation is documented in the README and the restart and concurrency tests demonstrate that normal paths produce no duplicates.

### Rate limiting and concurrency
Two independent limits, checked together:

| Limit | Source | Meaning |
|---|---|---|
| Sender-level | `MAX_EMAILS_PER_HOUR_PER_SENDER` (env) | Maximum sending capacity of one sender, shared by every campaign that uses it |
| Campaign-level | `campaign.hourlyLimit` (Compose field) | An additional cap for that one campaign |

There is no `min()` merge. A job may send only if **all three** conditions hold:
1. The sender has not exhausted its quota in the current window.
2. The campaign has not exhausted its quota in the current window.
3. At least `MIN_DELAY_BETWEEN_EMAILS_MS` has elapsed since the sender's last send.

Example: Campaign A (50/h) and Campaign B (200/h) share a sender capped at 200/h. A is held to 50/h by its own counter. B can use whatever sender capacity remains. Together they never exceed 200/h, regardless of which job checks first. If the Compose value exceeds the sender capacity, the UI shows a hint and the sender limit simply binds.

Implementation:
- Redis keys (TTL = 2 windows): `rl:sender:{senderId}:{window}`, `rl:campaign:{campaignId}:{window}`, `rl:last:{senderId}`.
- One Lua script runs atomically across both counters and the last-send timestamp. It reads time from Redis (`TIME`), so worker clock skew can't matter. Only if all three conditions pass does it increment both counters and set `rl:last`. Nothing is incremented on a denial. It returns `{code, retryAtMs}`: `0` allowed, `1` sender limit (retry at next window start), `2` campaign limit (next window start), `3` min delay (`last + minDelay`).
- `window = floor(now / RATE_LIMIT_WINDOW_MS)`. This is a fixed window. Trade-off: up to roughly 2x burst across a boundary. A sliding window is the documented alternative.
- `RATE_LIMIT_WINDOW_MS` defaults to one hour. Tests and the demo use 10 seconds. The same value is used in the Lua script, the counter keys, the next-window calculation and the Slack dedupe key, so behaviour can be shown quickly without waiting an hour.
- Ordering under overflow: overflowed jobs are all moved to the next window start. BullMQ delayed-set scoring breaks ties by insertion order, so original order is preserved as far as practical.
- Concurrency is safe because all shared state is in Redis or the DB, and every critical section is atomic.

### Slack notification (atomic dedupe)
- Triggered only when the denial reason is the **sender** limit (the PDF says "a sender's hourly limit"). A campaign-level hit is shown in the UI and logs but does not post to Slack.
- Dedupe key: `slack-notified:{senderId}:{window}`, created with `SET key 1 NX PX <2 windows>`. Only the worker whose `SET NX` succeeds sends the message. Concurrent workers skip.
- The webhook call is non-blocking with respect to rescheduling: the job is rescheduled first, the call runs in a try/catch with a short timeout, and a Slack outage can never lose or fail an email job. If the call fails, the dedupe key is deleted so the next limit hit can retry.
- If the user has no Slack integration, nothing happens and nothing throws.
- `lastNotifiedAt` on `SlackIntegration` is still written, for visibility and audit only. It is not used for dedupe.

### Behaviour under load (1000+ emails, same time)
- Enqueue is chunked, so the API returns quickly.
- The worker drains at `min(concurrency, minDelay spacing, sender cap, campaign cap)`.
- The first `limit` emails per sender go out in the current window. The rest are rescheduled, not failed, and drain window by window.
- A Slack alert fires once per sender per window.
- Demonstrated by `npm run load-test` (section 9).

---

## 4. Data model (Prisma)

- **User**: `id`, `googleId` (unique), `email`, `name`, `avatarUrl`
- **Sender**: `id`, `userId`, `email`, `smtpHost`, `smtpPort`, `smtpUser`, `smtpPassEnc` (Ethereal password, encrypted at rest with the same utility as Slack webhooks)
- **Campaign**: `id`, `userId`, `senderId`, `subject`, `bodyHtml`, `startTime`, `delaySeconds`, `hourlyLimit` (campaign-level cap), `idempotencyKey?` (unique with `userId`), plus a stored payload hash for the 409 check
- **Email**: `id`, `campaignId`, `userId`, `senderId`, `recipient`, `subject`, `scheduledAt`, `status` (`scheduled` | `processing` | `sent` | `failed`), `enqueuedAt?`, `processingStartedAt?`, `processingLeaseUntil?`, `claimToken?`, `sentAt?`, `messageId?`, `previewUrl?`, `error?`, `attempts`
  - Indexes: `(userId, status, scheduledAt)`, `(senderId, status)`, `(status, processingLeaseUntil)`, `(status, enqueuedAt)`
- **SlackIntegration**: `id`, `userId` (unique), `webhookUrlEnc`, `channel`, `teamName`, `lastNotifiedAt?` (audit only)

---

## 5. API surface

| Method | Path | Purpose |
|---|---|---|
| GET | `/auth/google` | Start Google OAuth (sets and stores `state`) |
| GET | `/auth/google/callback` | Validate `state`, exchange code, upsert user, set cookie, redirect to dashboard |
| GET | `/api/me` | Name, email, avatar for the header |
| POST | `/auth/logout` | Clear cookie |
| GET | `/api/senders` | List the user's senders (the "From" dropdown) |
| POST | `/api/senders` | Create an Ethereal account on demand (`nodemailer.createTestAccount`); seed 2 on first login |
| POST | `/api/campaigns` | Schedule: `{senderId, subject, bodyHtml, recipients[], startTime, delaySeconds, hourlyLimit}` |
| GET | `/api/emails?status=scheduled\|sent&page=` | Paginated lists (sent includes `failed`) |
| GET | `/api/emails/:id` | Detail view (`404` if not owned by the user) |
| GET | `/api/emails/search?q=&status=` | Elasticsearch-backed search, owner-filtered |
| GET | `/api/stats` | Counts for sidebar badges |
| GET | `/api/slack/connect` | Start Slack OAuth (sets and stores `state`) |
| GET | `/api/slack/callback` | Validate `state`, store encrypted webhook |
| DELETE | `/api/slack` | Disconnect |
| GET | `/api/slack/status` | Connected or not, for the UI |
| GET | `/admin/queues` | Bull Board (basic-auth protected) |

All input is validated with Zod. A global error handler returns `{ error: { code, message } }`.

### Authentication, authorization and data isolation
- **User scoping:** every campaign, sender, email, search and stats query is scoped by the authenticated user's ID, taken from the session and never from the request body. Fetching another user's resource by ID returns `404` (not `403`). A shared query helper (for example `scopedBy(userId)`) is used by every service so the filter cannot be forgotten. Creating a campaign verifies `senderId` belongs to the caller.
- **OAuth CSRF:** Google and Slack flows generate a random `state`, store it in a short-lived httpOnly cookie, and the callback rejects any mismatch or missing value. The callback state is single use.
- **Cookie and CORS:** session cookie is `httpOnly`, `secure` (in production), and `sameSite=lax`. CORS allows only `FRONTEND_URL` with `credentials: true`, and the frontend client sends `withCredentials`.
- **CSRF on state-changing requests:** all `POST`, `DELETE` and other mutating routes require `Content-Type: application/json` plus a custom header (`X-Requested-With`) and an `Origin` check against `FRONTEND_URL`. `GET` routes never change state (the Slack connect and callback GETs only redirect or complete the `state`-protected flow).
- **Secrets at rest:** `smtpPass` and Slack webhook URLs are encrypted with AES-256-GCM using `ENCRYPTION_KEY` (one `crypto` utility, two uses). Even though Ethereal credentials are disposable, the same hygiene applies.
- **Elasticsearch:** every indexed document carries `userId` (mapped as `keyword`). Every search wraps the query in a mandatory `filter: { term: { userId } }` added server-side. The client cannot supply or remove it.
- **Bull Board:** basic auth, operator only. It shows jobs across all users, so it is not exposed to normal users and its credentials are never reused.
- **Development bypass:** for Postman testing before OAuth exists, a `DEV_AUTH_BYPASS` flag injects a fixed development user. It is refused when `NODE_ENV=production` and removed or disabled before submission.

---

## 6. Project structure

```
reachinbox-scheduler/
├─ docker-compose.yml        # mysql, redis (AOF), elasticsearch (single node)
├─ README.md
├─ backend/
│  ├─ prisma/schema.prisma
│  └─ src/
│     ├─ config/env.ts       # Zod-validated env, single source of config
│     ├─ lib/                # prisma, redis, queue, es, crypto, logger
│     ├─ modules/
│     │  ├─ auth/ users/ senders/ campaigns/ emails/ slack/
│     │  └─ (each: routes, controller, service, schema)
│     ├─ queue/
│     │  ├─ emailQueue.ts
│     │  ├─ emailWorker.ts   # processor: claim (lease), gate, send, heartbeat, finalize
│     │  ├─ lease.ts         # claim, heartbeat, release helpers
│     │  ├─ rateLimiter.ts   # Lua script + wrapper
│     │  ├─ slackNotifier.ts # SET NX dedupe + non-blocking webhook call
│     │  └─ reconcile.ts     # boot pass + ongoing loop
│     ├─ search/             # index mapping, indexer, reindex script
│     ├─ middleware/         # auth, csrf, error, validate
│     ├─ server.ts           # API entry
│     └─ worker.ts           # worker entry
├─ scripts/load-test.ts
└─ frontend/
   └─ src/
      ├─ api/                # typed client + endpoints
      ├─ components/ui/      # Button, Input, Badge, Modal, Popover, Table, EmptyState, Spinner, Toast
      ├─ components/layout/  # Sidebar, AccountMenu, SearchBar
      ├─ features/auth/ compose/ emails/ slack/
      ├─ hooks/ lib/ types/
      └─ pages/              # Login, Scheduled, Sent, Compose, EmailDetail
```

### Frontend notes (matched to the Figma screenshots)
- **Login:** centered card, "Login with Google", green primary styling.
- **Shell:** left sidebar with the `ONB` logo, account card (avatar, name, email, chevron menu containing Logout and Connect Slack), outlined green Compose button, "CORE" group with Scheduled and Sent (active item has a light green pill and count). Top bar with search, filter, refresh.
- **Scheduled rows:** `To: name`, orange time badge (for example "Tue 9:15:12 AM"), bold subject, grey preview, star.
- **Sent rows:** grey "Sent" badge. Failed rows get a red badge (extends the Figma to satisfy the `failed` requirement).
- **Compose page:** back arrow, From dropdown, To (chips with "+N" overflow, "Upload List" button showing the detected count), Subject, Delay between 2 emails, Hourly Limit (labelled as this campaign's cap; hint shown if it exceeds the sender's capacity), rich-text editor (Tiptap, toolbar subset: undo/redo, bold, italic, underline, strike, lists, quote). Clock icon opens the **Send Later** popover (date and time picker, presets Tomorrow / 10 AM / 11 AM / 3 PM, Cancel / Done). Once a time is chosen the button reads "Send Later"; with none set it reads "Send" (start time = now). Each submit generates an `Idempotency-Key` so a double-click is harmless.
- CSV/text parsing runs client-side (PapaParse plus email regex, dedupe) to show the count. The server re-validates.
- Every list has skeleton loading, an empty state, and an error state with retry. Mutations surface toasts.
- Tailwind theme tokens: brand green, soft green (active/Google button), neutral greys, orange badge. Font: Inter.

---

## 7. Environment variables

```
# backend/.env
PORT=4000
NODE_ENV=development
FRONTEND_URL=http://localhost:5173
DATABASE_URL=mysql://root:root@localhost:3306/reachinbox
REDIS_URL=redis://localhost:6379
ELASTICSEARCH_URL=http://localhost:9200
SESSION_SECRET=
ENCRYPTION_KEY=                      # 32 bytes, encrypts Slack webhooks and SMTP passwords
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:4000/auth/google/callback
SLACK_CLIENT_ID=
SLACK_CLIENT_SECRET=
SLACK_REDIRECT_URI=                  # https required by Slack; use a tunnel if localhost is rejected
WORKER_CONCURRENCY=5
MIN_DELAY_BETWEEN_EMAILS_MS=2000
MAX_EMAILS_PER_HOUR_PER_SENDER=200   # sender-level capacity (shared by all campaigns)
RATE_LIMIT_WINDOW_MS=3600000         # 1 hour in production; 10000 for tests and demo
PROCESSING_LEASE_MS=60000            # must exceed the SMTP timeout; renewed by heartbeat
SMTP_TIMEOUT_MS=15000
RECONCILE_INTERVAL_MS=30000          # ongoing reconcile loop (setTimeout chain, not cron)
# BullMQ stalled-job settings (Issue 3 fix) — coordinate with PROCESSING_LEASE_MS
BULLMQ_LOCK_DURATION_MS=30000        # how long BullMQ holds a job lock before considering it stalled
BULLMQ_STALLED_INTERVAL_MS=30000     # how often BullMQ checks for stalled jobs
BULLMQ_MAX_STALLED_COUNT=1           # BullMQ default; after this many stalls the job moves to failed
DEV_AUTH_BYPASS=false                # true only for local Postman testing; refused in production
BULL_BOARD_USER=admin
BULL_BOARD_PASS=
```

---

## 8. Build order (about 39 hours of work inside the 48h window)

The email pipeline is the riskiest part (BullMQ, Redis and SMTP integration), so it is built before authentication and UI polish. Hours are planning estimates, not promises; the remaining ~9h of the window is reserved for integration failures and testing.

| Phase | Work | Est. |
|---|---|---|
| 1 | **Infrastructure and foundation:** monorepo, docker-compose (MySQL, Redis AOF, ES), Prisma schema, env validation, Express skeleton | 2h |
| 2 | **First end-to-end email (milestone):** senders (Ethereal), `POST /campaigns`, enqueue, worker send, finalize, lists API. Tested through Postman with the development user (`DEV_AUTH_BYPASS`) | 6h |
| 3 | **Authentication and frontend shell:** Google OAuth (with `state`), cookie session, CSRF, `/api/me`, login screen, dashboard layout, account menu | 4h |
| 4 | **Frontend functionality:** Compose page (editor, CSV upload, Send Later), Scheduled and Sent tables, API integration, loading/empty/error states | 8h |
| 5 | **Rate limiting and concurrency:** Lua gate (sender + campaign + min delay), configurable window, reschedule, concurrency config | 4h |
| 6 | **Reliability:** processing lease and heartbeat, restart recovery, graceful shutdown, idempotency key, enqueue retry and `enqueuedAt` reconcile (boot and ongoing) | 4h |
| 7 | **Search and queue monitoring:** Elasticsearch mapping, indexer (with `userId`), owner-filtered search API and search bar, Bull Board | 3h |
| 8 | **Slack integration:** OAuth with `state`, encrypted webhook, notifier with `SET NX` dedupe, connect/disconnect UI | 3h |
| 9 | **Figma polish:** email detail view, sidebar counts, recipient chips, remaining inexpensive UI details | 2h |
| 10 | **Testing and submission:** load test, restart test, README, demo video, submission | 3h |

Cut order if time runs short: P2 items, then the filter and star, then chips polish. Never cut anything in the P0 table. Remove or disable `DEV_AUTH_BYPASS` after phase 3.

---

## 9. Testing and verification

Each test proves a specific engineering property.

1. **Happy path:** schedule 3 emails 1 minute out, confirm they send and the Ethereal preview URLs open.
2. **Restart:** schedule 10 emails 2 minutes out, kill API and worker, restart, confirm all 10 send once at the right time (check no duplicate `messageId`s).
3. **Redis wipe:** `FLUSHALL`, restart, confirm reconcile re-enqueues scheduled rows.
4. **Concurrency:** run two worker processes with `WORKER_CONCURRENCY=5`, confirm each email is sent exactly once.
5. **Lease reclaim (crash without restart):** with a slow stubbed SMTP, `kill -9` one of two workers mid-send. Confirm the row stays `processing`, the lease expires, the surviving worker reclaims and sends it once, and that a slow-but-healthy send keeps its lease via heartbeat and is not reclaimed.
   5b. **BullMQ stalled-job recovery:** configure a very short `BULLMQ_LOCK_DURATION_MS` and `BULLMQ_MAX_STALLED_COUNT=1`. Crash a worker so BullMQ moves the job to its failed set. Confirm the reconciler detects the expired processing lease, finds the job in BullMQ's failed set, calls `job.retry()`, and the email is ultimately sent once and marked `sent`. Confirm a plain `queue.add()` for the same job ID while the failed job still exists in Redis does not create a second job.
6. **Load test:** `npm run load-test` schedules 1500 emails across 2 senders with `MAX_EMAILS_PER_HOUR_PER_SENDER=50`, `RATE_LIMIT_WINDOW_MS=10000`, a small `MIN_DELAY_BETWEEN_EMAILS_MS`, and a stub transport (so Ethereal is not hit 1500 times). Assert: sends per sender per window <= limit, nothing `failed`, overflow rows have later `scheduledAt`, order is roughly preserved, and Slack posts once per sender per window.
7. **Two campaigns, one sender:** campaign A (50/window) and campaign B (200/window) on one sender capped at 200. Assert A never exceeds 50 per window, and A plus B never exceed 200 per window, regardless of job interleaving.
8. **Slack:** not connected means no crash and no message; connect mid-run means the next limit hit posts without a redeploy; disconnect stops messages. With several workers hitting the limit at once, exactly one message is posted per sender per window. With the webhook URL broken, email jobs still reschedule and nothing is lost.
9. **Handoff failure window:** inject a failure (or kill the API) after the MySQL commit and before or during `addBulk`. Confirm the unenqueued rows are recovered by the ongoing reconciler without a restart, and all emails send once.
10. **Idempotency key:** submit the same `POST /api/campaigns` twice with one key and confirm a single campaign. Same key with a different payload returns `409`.
11. **Data isolation:** with two users, confirm user B gets `404` for user A's email ID, cannot use user A's `senderId`, never sees A's items in the list, stats or search results, and that OAuth callbacks reject a wrong `state`.
12. **Search:** query by subject and recipient returns scheduled and sent items for the owner only.

The crash-after-SMTP-before-DB-update window is documented, not claimed as solved. Tests 2, 4 and 5 show that normal restart and crash-recovery paths do not create duplicates.

---

## 10. Submission checklist

- [ ] Private GitHub repo, access granted to `Mitrajit` and `Yadav036`
- [ ] No cron anywhere (`crontab`, `node-cron`, `agenda`): grep to confirm. The reconcile loop uses a plain timer, and the README says so
- [ ] README covers: running backend (Express, Redis, DB, worker), running frontend, Ethereal and env setup, architecture (scheduling, restart persistence, lease-based crash recovery, rate limiting with separate sender and campaign limits, concurrency), chosen delay (for example "min 2 seconds between sends"), the configurable rate-limit window, the delivery-guarantee table (including the unavoidable ambiguous window), feature list mapped to backend/frontend, assumptions and trade-offs
- [ ] `DEV_AUTH_BYPASS` disabled and no secrets committed
- [ ] Demo video, 5 minutes max: create scheduled emails, show Scheduled and Sent tabs, show restart (stop, start, emails still send), show rate limiting under load (short window) plus the live Slack message, show Bull Board and search
- [ ] ClickUp submission form filled with repo, video and notes
- [ ] Code is original and written by you (the PDF warns that plagiarism leads to rejection), so be ready to explain every part of the queue, lease and gate logic

---

## 11. Assumptions and trade-offs to state in the README

- Fixed rate-limit windows rather than sliding windows (simpler, allows a boundary burst of up to about 2x). The window length is configurable.
- Sender-level and campaign-level limits are independent. The campaign limit never raises the sender limit.
- At-least-once delivery: a crash after SMTP accepts but before the DB update can cause a duplicate on retry. This is inherent to non-transactional SMTP plus a database. Exactly-once delivery is not claimed.
- Processing lease and claim token handle worker crashes; a lease that is too short could cause a duplicate on a very slow send, so it is configurable and renewed by heartbeat.
- DB is the source of truth with fixed job IDs and reconciliation, not a transactional outbox.
- Direct ES indexing with a reindex script instead of an indexing queue.
- Slack notifies only on sender-level limit hits. Dedupe is per sender per window and best effort if Slack is down.
- Attachments, star, filter and email/password login are out of scope.
- Ethereal passwords and Slack webhooks are both encrypted at rest.

---

## 12. Changes in v2

| # | Change | Sections touched |
|---|---|---|
| 1 | Processing lease (`processingStartedAt`, `processingLeaseUntil`) with heartbeat renewal; claim accepts `scheduled` or expired `processing`; ongoing reconcile in addition to boot reconcile. Added a `claimToken` so a worker that lost its lease cannot overwrite the new owner's result | 2, 3, 4, 7, 9 |
| 2 | Separate sender-level and campaign-level limits; the Lua gate checks sender, campaign and min delay atomically; `min()` rule removed | 1, 2, 3, 6, 9 |
| 3 | `RATE_LIMIT_WINDOW_MS` used consistently in Lua, keys, reschedule maths, Slack key and load test | 3, 7, 9 |
| 4 | Idempotency section rewritten with an honest guarantee table; exactly-once is not claimed | 1, 3, 9, 11 |
| 5 | Slack dedupe via `SET NX` on `slack-notified:{senderId}:{window}`; non-blocking webhook; `lastNotifiedAt` kept for audit | 3, 4, 9 |
| 6 | User data isolation, OAuth `state`, cookie and CORS settings, CSRF protection, encrypted `smtpPass`, owner-filtered Elasticsearch | 1, 2, 4, 5, 6, 7, 9 |
| 7 | DB-to-queue handoff: `enqueuedAt` marker, retryable `addBulk`, ongoing reconcile, explicit failure-window test | 3, 4, 9 |
| - | Build order reordered (pipeline before OAuth and UI); total corrected to about 39h; testing expanded | 8, 9 |

---

## 13. Pre-implementation corrections (v3)

Four issues identified and corrected before any code is written.

| # | Severity | Issue | Correction | Sections touched |
|---|---|---|---|---|
| 1 | Must fix | `attempts` incremented at claim, not at SMTP — rate-gate rejections falsely count as attempts | Removed `attempts = attempts + 1` from claim SQL. Added a dedicated `UPDATE … SET attempts = attempts + 1` immediately before the SMTP call. This is the only place `attempts` is ever written. | 3, 9 |
| 2 | Must fix | SMTP retry conflicts with processing lease — a valid lease blocks the BullMQ retry from claiming the email | Defined an explicit retry lifecycle: SMTP failure + retries remaining → release lease (guarded by `claimToken`) → re-throw for BullMQ backoff. Final failure → mark `failed` without releasing. Rate-gate denial → release and `moveToDelayed` (unchanged, never counts as attempt). Added event→transition table to section 3. | 3, 9 |
| 3 | Must fix | Reconciler blindly calls `queue.add()` even when the failed BullMQ job still occupies the same ID in Redis, blocking enqueue | Reconciler now checks BullMQ job state first: no job → add; active/waiting/delayed → skip; failed → prefer `job.retry()`, only replace after confirmed cleanup. Added `BULLMQ_LOCK_DURATION_MS`, `BULLMQ_STALLED_INTERVAL_MS`, `BULLMQ_MAX_STALLED_COUNT` env vars. Added test 5b. | 3, 7, 9 |
| 4 | Clarify | `addBulk()` failure described as leaving "exactly the unconfirmed rows unstamped" — misleading, some may already exist in Redis | Reworded: all rows with `enqueuedAt = NULL` remain eligible, including rows whose jobs may already exist in Redis. Retry with same job IDs; BullMQ deduplication handles the rest. Added `removeOnComplete`/`removeOnFail` warning. | 3 |
