import { Worker, Job, DelayedError } from 'bullmq';
import nodemailer from 'nodemailer';
import { redis } from '../lib/redis';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';
import { EMAIL_QUEUE_NAME } from '../lib/queue';
import { claimEmail, renewLease, releaseLease, incrementAttempts, markSent, markFailed } from './lease';
import { checkRateGate } from './rateLimiter';
import { notifySenderLimitHit } from './slackNotifier';
import { indexEmail } from '../search/indexer';
import { decrypt } from '../lib/crypto';

const logger = createLogger('worker');

export function startEmailWorker(): Worker {
  const worker = new Worker(EMAIL_QUEUE_NAME, processJob, {
    connection: redis,
    concurrency: env.WORKER_CONCURRENCY,
    lockDuration: env.BULLMQ_LOCK_DURATION_MS,
    stalledInterval: env.BULLMQ_STALLED_INTERVAL_MS,
    maxStalledCount: env.BULLMQ_MAX_STALLED_COUNT,
  });

  worker.on('failed', (job, err) => {
    logger.error(`Job ${job?.id} failed permanently`, err.message);
  });

  worker.on('error', (err) => {
    logger.error('Worker error', err.message);
  });

  return worker;
}

async function processJob(job: Job<{ emailId: string }>): Promise<void> {
  const { emailId } = job.data;
  logger.info(`Processing job ${job.id} for email ${emailId}`);

  const claimToken = await claimEmail(emailId);
  if (!claimToken) {
    logger.info(`Email ${emailId} already owned or finished — skipping`);
    return;
  }

  const email = await prisma.email.findUnique({
    where: { id: emailId },
    include: { campaign: true, sender: true },
  });

  if (!email) {
    logger.warn(`Email ${emailId} not found in DB — skipping`);
    return;
  }

  const gate = await checkRateGate({
    senderId: email.senderId,
    campaignId: email.campaignId,
    senderLimit: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
    campaignLimit: email.campaign.hourlyLimit,
  });

  if (gate.code !== 0) {
    // Rate-limit deferrals must not consume SMTP retry attempts; release the lease and move to delayed.
    const retryAt = new Date(gate.retryAtMs);
    await releaseLease(emailId, claimToken, retryAt);
    await job.moveToDelayed(gate.retryAtMs, job.token);

    if (gate.code === 1) {
      notifySenderLimitHit({
        senderId: email.senderId,
        senderEmail: email.sender.email,
        userId: email.userId,
      }).catch(() => {});
      logger.info(`Email ${emailId} deferred — sender limit; retry at ${retryAt.toISOString()}`);
    } else if (gate.code === 2) {
      logger.info(`Email ${emailId} deferred — campaign limit; retry at ${retryAt.toISOString()}`);
    } else {
      logger.info(`Email ${emailId} deferred — min delay; retry at ${retryAt.toISOString()}`);
    }

    throw new DelayedError();
  }

  const heartbeatInterval = Math.floor(env.PROCESSING_LEASE_MS / 3);
  const heartbeat = setInterval(async () => {
    await renewLease(emailId, claimToken).catch((err) =>
      logger.warn(`Heartbeat failed for ${emailId}`, err.message),
    );
  }, heartbeatInterval);

  try {
    // Count SMTP attempts only once the rate gate passes.
    await incrementAttempts(emailId, claimToken);

    const smtpPass = decrypt(email.sender.smtpPassEnc);
    const transport = nodemailer.createTransport({
      host: email.sender.smtpHost,
      port: email.sender.smtpPort,
      secure: email.sender.smtpPort === 465,
      auth: { user: email.sender.smtpUser, pass: smtpPass },
      connectionTimeout: env.SMTP_TIMEOUT_MS,
      greetingTimeout: env.SMTP_TIMEOUT_MS,
      socketTimeout: env.SMTP_TIMEOUT_MS,
    });

    const info = await transport.sendMail({
      from: email.sender.email,
      to: email.recipient,
      subject: email.subject,
      html: email.campaign.bodyHtml,
    });

    const previewUrl = nodemailer.getTestMessageUrl(info) || '';
    logger.info(`Email ${emailId} sent — messageId: ${info.messageId}`);

    const affected = await markSent(emailId, claimToken, {
      sentAt: new Date(),
      messageId: info.messageId,
      previewUrl: previewUrl as string,
    });

    if (affected === 0) {
      logger.warn(`Email ${emailId}: claimToken mismatch on markSent — stale worker, discarding`);
    } else {
      indexEmail({
        ...email,
        status: 'sent',
        sentAt: new Date(),
        messageId: info.messageId,
        previewUrl: previewUrl as string,
      }).catch(() => {});
    }
  } catch (smtpErr) {
    clearInterval(heartbeat);

    const isLastAttempt = job.attemptsMade >= (job.opts.attempts ?? 3) - 1;

    if (isLastAttempt) {
      const errorMsg = (smtpErr as Error).message;
      await markFailed(emailId, claimToken, errorMsg);
      logger.error(`Email ${emailId} permanently failed after all retries: ${errorMsg}`);
      indexEmail({ ...email, status: 'failed', error: errorMsg } as any).catch(() => {});
      return;
    }

    // Release the lease so the next BullMQ retry attempt can claim the row.
    await releaseLease(emailId, claimToken);
    logger.warn(
      `Email ${emailId} SMTP error (attempt ${job.attemptsMade + 1}) — releasing lease for retry`,
      (smtpErr as Error).message,
    );
    throw smtpErr;
  } finally {
    clearInterval(heartbeat);
  }
}
