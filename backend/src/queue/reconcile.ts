import { emailQueue } from '../lib/queue';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';

const logger = createLogger('reconcile');
const GRACE_PERIOD_MS = 60_000;

async function reconcile(): Promise<void> {
  const now = new Date();
  const graceCutoff = new Date(now.getTime() - GRACE_PERIOD_MS);

  const unstamped = await prisma.email.findMany({
    where: {
      status: 'scheduled',
      enqueuedAt: null,
      createdAt: { lt: graceCutoff },
    },
    select: { id: true, scheduledAt: true },
    take: 500,
  });

  for (const email of unstamped) {
    await safeEnqueue(email.id, email.scheduledAt);
  }

  if (unstamped.length > 0) {
    logger.info(`Reconcile: re-enqueued ${unstamped.length} un-stamped emails`);
  }

  const expiredLeases = await prisma.email.findMany({
    where: {
      status: 'processing',
      processingLeaseUntil: { lt: now },
    },
    select: { id: true, scheduledAt: true },
    take: 200,
  });

  for (const email of expiredLeases) {
    await handleExpiredLease(email.id, email.scheduledAt);
  }

  if (expiredLeases.length > 0) {
    logger.info(`Reconcile: handled ${expiredLeases.length} expired leases`);
  }
}

/**
 * Inspect the BullMQ job state before acting on an expired lease so we don't collide
 * with a live job or hit custom jobId deduplication on a stalled-failed job.
 */
async function handleExpiredLease(emailId: string, scheduledAt: Date): Promise<void> {
  const job = await emailQueue.getJob(emailId);

  if (!job) {
    await resetToScheduled(emailId);
    await safeEnqueue(emailId, scheduledAt);
    logger.info(`Reconcile: re-enqueued email ${emailId} (no job found)`);
    return;
  }

  const state = await job.getState();

  if (state === 'active' || state === 'waiting' || state === 'delayed') {
    logger.debug(`Reconcile: email ${emailId} job is ${state} — skipping`);
    return;
  }

  if (state === 'failed') {
    await resetToScheduled(emailId);
    try {
      await job.retry('failed');
      logger.info(`Reconcile: retried failed BullMQ job for email ${emailId}`);
    } catch (retryErr) {
      logger.warn(
        `Reconcile: job.retry() failed for ${emailId}, falling back to re-add`,
        (retryErr as Error).message,
      );
      try {
        await job.remove();
      } catch (_) {}
      await safeEnqueue(emailId, scheduledAt);
    }
    return;
  }

  await resetToScheduled(emailId);
  await safeEnqueue(emailId, scheduledAt);
  logger.info(`Reconcile: re-enqueued email ${emailId} (job state was ${state})`);
}

async function resetToScheduled(emailId: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE emails
    SET status = 'scheduled',
        claimToken = NULL,
        processingLeaseUntil = NULL,
        processingStartedAt = NULL
    WHERE id = ${emailId} AND status = 'processing'
  `;
}

async function safeEnqueue(emailId: string, scheduledAt: Date): Promise<void> {
  const delay = Math.max(0, scheduledAt.getTime() - Date.now());
  try {
    await emailQueue.add('send-email', { emailId }, { jobId: emailId, delay });
    await prisma.email.update({
      where: { id: emailId },
      data: { enqueuedAt: new Date() },
    });
  } catch {
    logger.debug(`Reconcile: add for ${emailId} ignored (likely already exists)`);
  }
}

export async function runBootReconcile(): Promise<void> {
  logger.info('Running boot reconcile...');
  await reconcile();
  logger.info('Boot reconcile complete');
}

export function startReconcileLoop(): void {
  async function loop() {
    try {
      await reconcile();
    } catch (err) {
      logger.error('Reconcile loop error', (err as Error).message);
    } finally {
      setTimeout(loop, env.RECONCILE_INTERVAL_MS);
    }
  }

  setTimeout(loop, env.RECONCILE_INTERVAL_MS);
  logger.info(`Reconcile loop started (interval=${env.RECONCILE_INTERVAL_MS}ms)`);
}
