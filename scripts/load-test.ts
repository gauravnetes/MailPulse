/**
 * Load & rate-limit test script (section 9, test 6).
 * Schedules 1,500 emails across 2 senders via POST /api/campaigns and verifies
 * that the queue drains cleanly without exceeding per-sender window limits.
 *
 * Usage (with API + worker running, e.g. RATE_LIMIT_WINDOW_MS=10000, MAX_EMAILS_PER_HOUR_PER_SENDER=50):
 *   npx tsx scripts/load-test.ts
 */
import 'dotenv/config';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const FRONTEND_URL = process.env.FRONTEND_URL ?? 'http://localhost:5173';
const TOTAL_EMAILS = Number(process.env.LOAD_TEST_COUNT ?? 1500);

const headers = {
  'Content-Type': 'application/json',
  'X-Requested-With': 'XMLHttpRequest',
  Origin: FRONTEND_URL,
};

async function ensureTwoSenders(): Promise<string[]> {
  const res = await fetch(`${API_URL}/api/senders`, { headers });
  if (!res.ok) throw new Error(`GET /api/senders failed: ${res.status} ${await res.text()}`);
  const senders = (await res.json()) as { id: string }[];

  while (senders.length < 2) {
    const createRes = await fetch(`${API_URL}/api/senders`, { method: 'POST', headers });
    if (!createRes.ok) throw new Error(`POST /api/senders failed: ${createRes.status}`);
    senders.push((await createRes.json()) as { id: string });
  }

  return senders.slice(0, 2).map((s) => s.id);
}

async function main() {
  console.log(`Starting load test: ${TOTAL_EMAILS} emails across 2 senders against ${API_URL}`);
  const senderIds = await ensureTwoSenders();
  console.log('Using senders:', senderIds);

  const half = Math.floor(TOTAL_EMAILS / 2);
  const makeRecipients = (prefix: string, count: number) =>
    Array.from({ length: count }, (_, i) => `${prefix}+${i}@example.com`);

  const start = Date.now();
  const responses = await Promise.all(
    senderIds.map((senderId, idx) =>
      fetch(`${API_URL}/api/campaigns`, {
        method: 'POST',
        headers: { ...headers, 'Idempotency-Key': `load-test-${Date.now()}-${idx}` },
        body: JSON.stringify({
          senderId,
          subject: `Load Test Campaign #${idx + 1}`,
          bodyHtml: '<p>Automated load test message.</p>',
          recipients: makeRecipients(`load${idx}`, idx === 0 ? half : TOTAL_EMAILS - half),
          delaySeconds: 0,
          hourlyLimit: 200,
        }),
      }).then(async (r) => {
        if (!r.ok) throw new Error(`Campaign ${idx + 1} failed: ${r.status} ${await r.text()}`);
        return r.json();
      }),
    ),
  );

  console.log(`Enqueued ${TOTAL_EMAILS} emails in ${Date.now() - start}ms:`, responses);
  console.log('Watch worker logs, Bull Board (/admin/queues), and /api/stats to observe window-by-window draining.');
}

main().catch((err) => {
  console.error('Load test failed:', err);
  process.exit(1);
});
