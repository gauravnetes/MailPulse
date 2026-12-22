# MailPulse

A full-stack email scheduler. You upload a list of recipients, pick a start time, and the system sends one email per recipient at the right time, even if the server restarts.

**Stack:** Express + TypeScript, MySQL 8 (Prisma), BullMQ + Redis, Elasticsearch, Nodemailer with Ethereal SMTP, Slack OAuth, React + Vite + Tailwind.

**Demo video (5 min):** [Watch the demo on YouTube](https://youtu.be/QwEfuf7874k)

---

## 1. Features implemented

### Backend

| Requirement | How it is done |
|---|---|
| Accept schedule requests via API | `POST /api/campaigns` (one campaign per Compose submission, one job per recipient) |
| Store in a relational DB | MySQL 8 through Prisma |
| Schedule without cron | One BullMQ delayed job per email. No cron library or OS cron is used |
| Multiple senders via Ethereal | `senders` table, one Nodemailer transport per sender |
| Survive restarts, no duplicates | Redis AOF, MySQL as source of truth, processing lease, reconciler (see section 5) |
| Worker concurrency | `WORKER_CONCURRENCY` |
| Minimum delay between sends | `MIN_DELAY_BETWEEN_EMAILS_MS` (default 2000 ms, so 2 seconds between sends per sender) |
| Hourly rate limit | Redis counters per sender and per campaign, safe across many workers |
| Slack message on rate limit | Slack OAuth, message sent through the user's webhook |
| Searchable emails | Elasticsearch index, `GET /api/emails/search` |
| Live queue dashboard | Bull Board at `/admin/queues` |
| Idempotency | Fixed job ID, atomic DB claim, `Idempotency-Key` header |

### Frontend

| Requirement | Where |
|---|---|
| Real Google login, name, email, avatar, logout | Login page, account menu |
| Dashboard with Scheduled and Sent tabs | Sidebar layout |
| Compose New Email: subject, body, CSV or text upload with detected count, start time, delay, hourly limit | Compose page |
| Scheduled table (email, subject, scheduled time, status) | Scheduled page |
| Sent table (email, subject, sent time, sent or failed) | Sent page |
| Loading, empty and error states, toasts | Every list and form |
| Connect or disconnect Slack | Account menu |

---

## 2. Prerequisites

- Node.js 20 or newer
- Docker and Docker Compose
- A Google Cloud OAuth client (section 4 explains how)
- Optional: a Slack app and an HTTPS tunnel such as ngrok, only for the Slack feature

---

## 3. Run it locally

```bash
# 1. Install dependencies (from the repo root)
npm install

# 2. Start MySQL, Redis (with AOF) and Elasticsearch
docker compose up -d

# 3. Create the backend config, then fill in the values (section 4)
cp backend/.env.example backend/.env

# 4. Create the database tables
cd backend
npx prisma generate
npx prisma db push
cd ..
```

Elasticsearch can take up to a minute to become ready the first time.

Start the three processes, each in its own terminal:

```bash
# API server  ->  http://localhost:4000
npm run dev --workspace=backend

# BullMQ worker (a separate process on purpose)
npm run dev:worker --workspace=backend

# Frontend  ->  http://localhost:5173
npm run dev --workspace=frontend
```

The frontend reads its API address from `frontend/.env`:

```
VITE_API_URL=http://localhost:4000
```

Open http://localhost:5173 and log in with Google.

Useful URLs:
- Queue dashboard: http://localhost:4000/admin/queues (user and password from `BULL_BOARD_USER` and `BULL_BOARD_PASS`)
- Search: `GET /api/emails/search?q=<text>` (only returns the logged-in user's emails)

To call the API from Postman without Google login, set `DEV_AUTH_BYPASS=true` in `backend/.env`. This is for local development only, is off by default, and the server refuses it when `NODE_ENV=production`.

---

## 4. Environment variables (`backend/.env`)

| Variable | Example | What it does |
|---|---|---|
| `PORT` | `4000` | API port |
| `NODE_ENV` | `development` | |
| `FRONTEND_URL` | `http://localhost:5173` | Allowed CORS origin and login redirect |
| `DATABASE_URL` | `mysql://root:root@localhost:3306/reachinbox` | MySQL connection |
| `REDIS_URL` | `redis://localhost:6379` | Redis connection |
| `ELASTICSEARCH_URL` | `http://localhost:9200` | Elasticsearch connection |
| `SESSION_SECRET` | random string | Signs the session cookie |
| `ENCRYPTION_KEY` | 32 random bytes | Encrypts Slack webhook URLs and SMTP passwords |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | from Google Cloud | Google login |
| `GOOGLE_REDIRECT_URI` | `http://localhost:4000/auth/google/callback` | Must match the Google console exactly |
| `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` | from Slack | Slack OAuth |
| `SLACK_REDIRECT_URI` | `https://<tunnel>/api/slack/callback` | Slack requires HTTPS |
| `WORKER_CONCURRENCY` | `5` | Jobs one worker process runs in parallel |
| `MIN_DELAY_BETWEEN_EMAILS_MS` | `2000` | Minimum gap between two sends from the same sender |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | `200` | Sender limit per window, shared by all campaigns using that sender |
| `RATE_LIMIT_WINDOW_MS` | `3600000` | Length of one rate-limit window (1 hour). Use `10000` to demo quickly |
| `PROCESSING_LEASE_MS` | `60000` | How long a worker owns an email before others may take it over |
| `SMTP_TIMEOUT_MS` | `15000` | Must be shorter than the lease |
| `RECONCILE_INTERVAL_MS` | `30000` | How often the recovery loop runs |
| `BULLMQ_LOCK_DURATION_MS` | `30000` | BullMQ job lock time |
| `BULLMQ_STALLED_INTERVAL_MS` | `30000` | How often BullMQ checks for stalled jobs |
| `BULLMQ_MAX_STALLED_COUNT` | `1` | Stalls allowed before BullMQ marks a job failed |
| `DEV_AUTH_BYPASS` | `false` | Local testing only |
| `BULL_BOARD_USER`, `BULL_BOARD_PASS` | | Basic auth for the queue dashboard |

### Ethereal email setup

Ethereal is a fake SMTP service: emails are accepted but never delivered to a real inbox.

- No manual sign-up is needed. The backend creates Ethereal accounts automatically (`POST /api/senders`) and creates two senders the first time a user logs in.
- Each sent email gets a **preview URL**. Open it from the Sent tab or the email detail view to see the message.
- To see all messages of a sender, log in at https://ethereal.email/login with that sender's SMTP user and password.
- Ethereal passwords are stored encrypted in the database.

### Google login setup

1. In Google Cloud Console, create an OAuth client of type "Web application".
2. Add `http://localhost:4000/auth/google/callback` as an authorized redirect URI.
3. Copy the client ID and secret into `backend/.env`.

### Slack setup

1. Create a Slack app and add the `incoming-webhook` scope.
2. Start an HTTPS tunnel to port 4000 (for example `ngrok http 4000`) and add `https://<tunnel>/api/slack/callback` as the redirect URL in the Slack app. Use the same value for `SLACK_REDIRECT_URI`.
3. In the dashboard, open the account menu and click **Connect Slack**. Choose a channel.
4. Use **Disconnect** in the same menu to stop notifications. You can reconnect at any time without restarting anything.

If Slack is not connected, hitting a rate limit does nothing extra and nothing crashes.

---

## 5. How it works

### System overview

```mermaid
flowchart LR
    UI[React dashboard] -->|1 schedule request| API[Express API]
    API -->|2 save campaign and emails| DB[(MySQL)]
    API -->|3 add delayed jobs| Q[(Redis and BullMQ)]
    API -->|4 index emails| ES[(Elasticsearch)]
    Q -->|5 job is due| W[Worker]
    W -->|claim email and save result| DB
    W -->|rate limit check| Q
    W -->|send| SMTP[Ethereal SMTP]
    W -->|sender limit hit| SL[Slack]
    W -->|update document| ES
    R[Reconciler] -->|re-add missing jobs| Q
    R -->|find unfinished emails| DB
```

### Why campaigns?

The assignment describes one Compose form: a subject, a body, a list of recipients, a start time, a delay between emails and an hourly limit. Those settings belong to a whole batch, not to a single email. So we model one Compose submission as a **campaign**, and every recipient in it becomes its own `Email` row and its own BullMQ job.

```
Campaign (subject, body, sender, start time, delay, hourly limit)
   |-- Email 1 (recipient A)  -> one delayed job
   |-- Email 2 (recipient B)  -> one delayed job
   `-- Email N (recipient N)  -> one delayed job
```

Why this helps:
- **The form fields have a clear home.** "Delay between emails" and "Hourly limit" are stored once on the campaign and applied to all of its emails.
- **Consistent hourly limits.** The campaign limit is its own counter, separate from the sender limit. Two campaigns that share a sender can never break the sender's quota, whichever one is checked first.
- **One request, one transaction.** `POST /api/campaigns` is the schedule API. It saves the campaign and all its emails together, so a failure never leaves half a batch behind.
- **Safe double-clicks.** The `Idempotency-Key` is checked once per submission, so clicking Schedule twice creates one campaign.
- **Per-email reliability.** Because each recipient is a separate job, each email is claimed, retried and tracked on its own. One failed email does not affect the others.
- **Simple for single emails.** A single email is just a campaign with one recipient, so there is only one code path to maintain.

The dashboard still shows individual emails (as the assignment asks). The campaign is the grouping behind the scenes.

### Scheduling

1. `POST /api/campaigns` saves the campaign and one `Email` row per recipient in MySQL, in a single transaction. Email *n* is scheduled at `startTime + n × delay`.
2. The API then adds one BullMQ delayed job per email (`jobId = email id`, in chunks of 500). Rows are marked as enqueued only after BullMQ confirms the chunk.
3. When a job's time arrives, a worker:
   1. **Claims** the email in MySQL. This is a single atomic update, so only one worker can own it.
   2. **Checks the rate limit** in Redis (details below).
   3. **Sends** through the sender's Ethereal account.
   4. **Saves the result** (`sent` or `failed`) and updates Elasticsearch.

No cron is used. Timing comes from BullMQ delayed jobs. The recovery loop described under "Persistence on restart" is a plain timer inside the process, not a cron library.

What a worker does when a job becomes due:

```mermaid
flowchart TD
    A[Job is due] --> B{Claim email in MySQL}
    B -->|already sent or failed| Z[Done]
    B -->|owned by a live worker| D[Delay job until the lease expires]
    B -->|claimed| C{Rate check}
    C -->|denied| E[Release claim and move job to next free slot]
    C -->|allowed| F[Send through Ethereal]
    F -->|success| G[Mark sent]
    F -->|error and retries left| H[Release claim and let BullMQ retry]
    F -->|error and no retries left| I[Mark failed]
    E -->|sender limit hit| S[Slack message once per window]
```

### Persistence on restart

- Redis runs with AOF, so delayed jobs survive a Redis restart. Jobs are never held only in server memory.
- MySQL is the source of truth for every email.
- **Processing lease:** when a worker claims an email it also stores a lease expiry time and renews it while sending. If the worker crashes, the lease expires and another worker takes the email over. A slow but healthy worker keeps renewing, so it is not mistaken for a crashed one.
- **Reconciler:** runs at startup and then on a timer. It finds emails that are missing a job (for example after Redis was wiped or the API crashed after saving to MySQL) and emails whose lease expired. It checks the BullMQ job first. If BullMQ moved a stalled job to its failed list, the reconciler recovers it with BullMQ's retry. If no job exists, it adds one. Adding a job with an existing ID is ignored, so repeating this is safe.
- Completed and failed jobs are kept in Redis (not removed right away), because BullMQ only blocks duplicate job IDs while the job still exists.
- On shutdown (`SIGTERM`) the worker finishes jobs that are already running.

### Retries

- If sending fails, the worker releases its lease and BullMQ retries with exponential backoff, up to 3 attempts. After the last failure the email is marked `failed`.
- The `attempts` column counts real SMTP attempts only. A rate-limit delay does not count as an attempt.

### Rate limiting

Two separate limits are checked together:

| Limit | Setting | Meaning |
|---|---|---|
| Sender | `MAX_EMAILS_PER_HOUR_PER_SENDER` | Maximum emails per window for one sender, across all its campaigns |
| Campaign | "Hourly Limit" field in Compose | An extra cap for that one campaign |

An email may be sent only if all three are true: the sender is under its limit, the campaign is under its limit, and at least `MIN_DELAY_BETWEEN_EMAILS_MS` has passed since that sender's last send.

How it is enforced:
- Counters live in Redis, keyed by sender (or campaign) and time window. They are not in memory, so any number of workers share them.
- One Redis Lua script checks all three rules and updates the counters in a single atomic step, using Redis's own clock. Nothing is counted when a send is denied.
- A window is `floor(now / RATE_LIMIT_WINDOW_MS)`, which is one hour by default.

When a limit is hit, the job is **not** dropped or failed. It is moved to the start of the next window (or to the end of the minimum delay) with BullMQ's `moveToDelayed`, and the email stays `scheduled`. Jobs that overflow move together, and BullMQ keeps insertion order for equal times, so the original order is preserved as far as practical.

### Concurrency

Each worker runs `WORKER_CONCURRENCY` jobs at once, and you can run several worker processes. This is safe because all shared state is in MySQL (atomic claim) or Redis (atomic Lua script).

### Behaviour under load (1000+ emails at the same time)

- Scheduling returns quickly because jobs are added in chunks.
- Each sender sends at most its limit per window, no faster than the minimum delay allows.
- The remaining emails wait in the next windows and drain window by window. None are lost or failed.
- A Slack message is sent once per sender per window, even if many workers hit the limit together (a Redis `SET ... NX` key decides which worker sends it).

### Delivery guarantees

| Situation | Protection |
|---|---|
| User double-clicks Schedule | `Idempotency-Key` header (a different payload with the same key returns `409`) |
| Same email enqueued twice | Fixed job ID plus database checks |
| Two workers pick the same email | Atomic claim with lease |
| API or worker restarts | Redis persistence and the reconciler |
| Worker crashes before SMTP accepts the email | Lease expires, another worker sends it once |
| Crash after SMTP accepts but before MySQL is updated | **Not fully preventable.** SMTP and MySQL cannot share one transaction, so a retry may send that email twice (at-least-once delivery) |

We do not claim exactly-once delivery. The restart and multi-worker tests show that normal paths create no duplicates.

### Security notes

- Every query (emails, senders, campaigns, search, stats) is limited to the logged-in user. Other users' IDs return `404`.
- Google and Slack login use a `state` check against forged callbacks.
- The session cookie is `httpOnly` and `sameSite`, and write requests need a custom header and a matching origin.
- Slack webhooks and SMTP passwords are encrypted in the database.
- Elasticsearch searches always include the user's ID as a filter.

---

## 6. How to test the key behaviours

**Restart test**
1. Schedule 10 emails about 2 minutes ahead.
2. Stop the API and worker, then start them again.
3. All 10 emails are sent once at the right time. Check that the Ethereal message IDs are unique.

**Rate limit and load test**

Set these in `backend/.env`, then restart the API and worker:

```
RATE_LIMIT_WINDOW_MS=10000
MAX_EMAILS_PER_HOUR_PER_SENDER=50
MIN_DELAY_BETWEEN_EMAILS_MS=50
```

The minimum delay must be small here. With the default 2 seconds, a sender can only send 5 emails in a 10-second window and would never reach 50.

```bash
npm run load-test
```

The script schedules 1500 emails across 2 senders and prints the sends per sender per window. Expected result: never more than 50 per sender per window, no `failed` emails, and overflow emails moved to later windows. If Slack is connected, you will see one message per sender per window. Restore the default values afterwards.

**Crash test:** run two workers, stop one with `kill -9` while it is sending, and check that the other worker sends the email once after the lease expires.

---

## 7. Assumptions, shortcuts and trade-offs

- **Fixed windows:** limits reset at window boundaries. A sender can send up to about twice its limit across two neighbouring windows. A sliding window would fix this but is more complex.
- **Independent limits:** the campaign limit can never raise the sender limit.
- **At-least-once delivery** in the crash-after-SMTP case (see delivery guarantees).
- **No outbox pattern:** MySQL is the source of truth and the reconciler repairs gaps between MySQL and the queue.
- **Direct Elasticsearch indexing** with a `reindex` script, instead of a separate indexing queue.
- **Slack** notifies on sender-limit hits only. If Slack is down, the message may be skipped, but emails are never lost.
- **Minimum delay** is applied per sender.
- **Campaigns:** the assignment does not mention campaigns. We added them as the container for one Compose submission (see "Why campaigns?"). The cost is one extra table; the benefit is clear per-batch settings and limits.
- **Login page:** only the Google button is shown. The email/password form in the Figma is not built because the assignment only asks for Google login.
- **Not built:** attachments, star and filter buttons.
- **Ethereal** accounts are throwaway test accounts.

---

## 8. Project structure

```
backend/   Express API, BullMQ worker, Prisma schema, Lua rate limiter, reconciler
frontend/  React app (api client, ui components, pages, features)
scripts/   load-test.ts
docker-compose.yml   MySQL, Redis (AOF), Elasticsearch
```
