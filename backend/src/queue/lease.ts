import crypto from 'crypto';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';

const logger = createLogger('lease');

/** Atomically claim an email job. Returns the claimToken on success, null if claim fails. */
export async function claimEmail(emailId: string): Promise<string | null> {
  const token = crypto.randomUUID();
  const leaseSeconds = Math.ceil(env.PROCESSING_LEASE_MS / 1000);

  const result = await prisma.$executeRaw`
    UPDATE emails
    SET status = 'processing',
        claimToken = ${token},
        processingStartedAt = NOW(3),
        processingLeaseUntil = NOW(3) + INTERVAL ${leaseSeconds} SECOND
    WHERE id = ${emailId}
      AND (
        status = 'scheduled'
        OR (status = 'processing' AND processingLeaseUntil < NOW(3))
      )
  `;

  if (result === 0) {
    logger.debug(`Claim failed for email ${emailId} — another worker holds it or it's done`);
    return null;
  }

  logger.debug(`Claimed email ${emailId} with token ${token}`);
  return token;
}

/** Renew the processing lease (heartbeat). Guarded by claimToken. */
export async function renewLease(emailId: string, claimToken: string): Promise<void> {
  const leaseSeconds = Math.ceil(env.PROCESSING_LEASE_MS / 1000);
  await prisma.$executeRaw`
    UPDATE emails
    SET processingLeaseUntil = NOW(3) + INTERVAL ${leaseSeconds} SECOND
    WHERE id = ${emailId} AND claimToken = ${claimToken}
  `;
}

/**
 * Release the processing lease (rate-gate denial or SMTP failure with retries remaining).
 * Sets status back to 'scheduled', clears token and lease.
 * Guarded by claimToken so a stale worker cannot overwrite a healthy one.
 */
export async function releaseLease(
  emailId: string,
  claimToken: string,
  scheduledAt?: Date,
): Promise<void> {
  if (scheduledAt) {
    await prisma.$executeRaw`
      UPDATE emails
      SET status = 'scheduled',
          claimToken = NULL,
          processingLeaseUntil = NULL,
          scheduledAt = ${scheduledAt}
      WHERE id = ${emailId} AND claimToken = ${claimToken}
    `;
  } else {
    await prisma.$executeRaw`
      UPDATE emails
      SET status = 'scheduled',
          claimToken = NULL,
          processingLeaseUntil = NULL
      WHERE id = ${emailId} AND claimToken = ${claimToken}
    `;
  }
}

/** Increment the attempts counter immediately before an SMTP call. */
export async function incrementAttempts(emailId: string, claimToken: string): Promise<void> {
  await prisma.$executeRaw`
    UPDATE emails
    SET attempts = attempts + 1
    WHERE id = ${emailId} AND claimToken = ${claimToken}
  `;
}

/** Mark an email as permanently failed (all SMTP retries exhausted). */
export async function markFailed(
  emailId: string,
  claimToken: string,
  error: string,
): Promise<void> {
  await prisma.$executeRaw`
    UPDATE emails
    SET status = 'failed',
        claimToken = NULL,
        processingLeaseUntil = NULL,
        error = ${error}
    WHERE id = ${emailId} AND claimToken = ${claimToken}
  `;
}

/** Mark an email as sent. Returns 0 if claimToken no longer matches (stale worker). */
export async function markSent(
  emailId: string,
  claimToken: string,
  data: { sentAt: Date; messageId: string; previewUrl: string },
): Promise<number> {
  return prisma.$executeRaw`
    UPDATE emails
    SET status = 'sent',
        claimToken = NULL,
        processingLeaseUntil = NULL,
        sentAt = ${data.sentAt},
        messageId = ${data.messageId},
        previewUrl = ${data.previewUrl}
    WHERE id = ${emailId} AND claimToken = ${claimToken}
  `;
}
