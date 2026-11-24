# ReachInbox — Fullstack Email Job Scheduler

A scalable, crash-resilient email scheduling and campaign management system built with **Express**, **TypeScript**, **MySQL 8 (Prisma)**, **BullMQ + Redis (AOF)**, **Elasticsearch**, **Nodemailer (Ethereal SMTP)**, **Slack OAuth**, and **React + Vite + Tailwind**.

---

## Architecture Overview

- **Persistent Scheduling (No Cron):** `POST /api/campaigns` writes the campaign and recipient `Email` rows to MySQL in a single transaction, then enqueues one BullMQ delayed job per email (`jobId = email.id`, `delay = scheduledAt - now`) in chunks of 500. No cron library (`crontab`, `node-cron`, `agenda`) is used anywhere — ongoing reconciliation uses a plain `setTimeout` chain.
- **Atomic Claim & Processing Lease:** Workers claim jobs atomically using a per-claim `claimToken` and a `processingLeaseUntil` timestamp (`NOW(3) + INTERVAL :leaseSeconds SECOND`). A heartbeat extends the lease every `lease / 3` while SMTP is in flight.
  - `attempts` is incremented **immediately before the SMTP call** (not at claim time), so rate-limit deferrals never consume retry attempts.
  - On a non-final SMTP failure, the worker explicitly releases the processing lease (guarded by `claimToken`) before re-throwing for BullMQ's exponential backoff. On the final failure, the row is marked `failed`.
- **Reconciler & BullMQ Failed-Job Recovery:** Both boot reconcile and the ongoing `setTimeout` loop recover un-stamped rows (`enqueuedAt IS NULL`) and expired-lease `processing` rows. For expired leases, the reconciler inspects the BullMQ job state first and prefers `job.retry()` when BullMQ moved a stalled job to its `failed` set.
- **Multi-Worker Rate Limiting (Redis Lua Gate):** A single atomic Lua script checks three conditions using Redis `TIME`:
  1. Sender hourly limit (`MAX_EMAILS_PER_HOUR_PER_SENDER`, shared across all campaigns using that sender)
  2. Campaign hourly limit (`campaign.hourlyLimit`, per-campaign cap)
  3. Minimum delay between sends (`MIN_DELAY_BETWEEN_EMAILS_MS`, default `2000ms`)
  Denied jobs are rescheduled via `job.moveToDelayed(retryAt)` + `DelayedError` without failing or consuming attempts.
- **Slack Notifications:** Sender-limit hits trigger a non-blocking Slack incoming-webhook post deduplicated atomically per sender per window (`SET slack-notified:{senderId}:{window} 1 NX PX <2 windows>`).
- **Search & Observability:** Emails are indexed in Elasticsearch with mandatory server-side `userId` filtering (`GET /api/emails/search`), and Bull Board is mounted at `/admin/queues` behind Basic Auth.

### Delivery Guarantees

| Scenario | Protection |
|---|---|
| Double-click / retry on Schedule | `Idempotency-Key` header (returns `409` on payload mismatch) |
| Duplicate enqueue of same email | Deterministic `jobId = email.id` (`removeOnComplete: false`, `removeOnFail: false`) |
| Concurrent workers claiming same email | Atomic DB claim with `claimToken` + `processingLeaseUntil` |
| API/Worker restart while waiting | Redis AOF persistence + boot & ongoing reconciler |
| Worker crash mid-send (before SMTP accept) | Lease expires → surviving worker reclaims & sends |
| Crash after SMTP accept, before DB update | **Unavoidable ambiguous delivery window** (inherent to non-transactional SMTP + DB; at-least-once delivery) |

---

## Running Locally

### 1. Start Infrastructure
```bash
docker compose up -d
```
Starts MySQL 8 (`3306`), Redis 7 with AOF (`6379`), and Elasticsearch 8 (`9200`).

### 2. Configure Backend
```bash
cp backend/.env.example backend/.env
# Fill in GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, SLACK_CLIENT_ID, SLACK_CLIENT_SECRET
# (For local API testing without Google OAuth, DEV_AUTH_BYPASS=true is supported in non-production)
```

Push the Prisma schema and generate the client:
```bash
cd backend
npx prisma generate
npx prisma db push
```

### 3. Run API, Worker, and Frontend
In separate terminals (or via root `npm run dev`):
```bash
# Terminal 1 — API server (http://localhost:4000)
npm run dev --workspace=backend

# Terminal 2 — BullMQ worker
npm run dev:worker --workspace=backend

# Terminal 3 — React SPA (http://localhost:5173)
npm run dev --workspace=frontend
```

### 4. Load Test (1,500+ Emails & Rate Limit Window)
Set `RATE_LIMIT_WINDOW_MS=10000` and `MAX_EMAILS_PER_HOUR_PER_SENDER=50` in `backend/.env`, restart API + worker, then run:
```bash
npx tsx scripts/load-test.ts
```

---

## Environment Variables (`backend/.env`)

See [`backend/.env.example`](backend/.env.example) for the complete list, including `WORKER_CONCURRENCY`, `MIN_DELAY_BETWEEN_EMAILS_MS`, `MAX_EMAILS_PER_HOUR_PER_SENDER`, `RATE_LIMIT_WINDOW_MS`, `PROCESSING_LEASE_MS`, `SMTP_TIMEOUT_MS`, `BULLMQ_LOCK_DURATION_MS`, `BULLMQ_STALLED_INTERVAL_MS`, `BULLMQ_MAX_STALLED_COUNT`, and `RECONCILE_INTERVAL_MS`.
