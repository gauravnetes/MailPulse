import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { getUser } from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import { emailQueue } from '../../lib/queue';
import { createError } from '../../middleware/error';
import { createLogger } from '../../lib/logger';
import { indexEmails } from '../../search/indexer';
import type { CreateCampaignInput } from './campaigns.schema';

const logger = createLogger('campaigns');
const ENQUEUE_CHUNK_SIZE = 500;
const ENQUEUE_RETRY_ATTEMPTS = 3;
const ENQUEUE_RETRY_DELAY_MS = 1000;

function payloadHash(input: CreateCampaignInput): string {
  const canonical = JSON.stringify({
    senderId: input.senderId,
    subject: input.subject,
    bodyHtml: input.bodyHtml,
    recipients: [...input.recipients].sort(),
    startTime: input.startTime?.toISOString(),
    delaySeconds: input.delaySeconds,
    hourlyLimit: input.hourlyLimit,
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

async function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function createCampaign(req: Request, res: Response, next: NextFunction) {
  try {
    const user = getUser(req);
    const input: CreateCampaignInput = req.body;
    const idempotencyKey = req.header('Idempotency-Key') ?? input.idempotencyKey;

    // Idempotency check
    if (idempotencyKey) {
      const existing = await prisma.campaign.findFirst({
        where: { userId: user.id, idempotencyKey },
      });
      if (existing) {
        const hash = payloadHash(input);
        if (existing.payloadHash !== hash) {
          throw createError(
            'Idempotency key reused with different payload',
            409,
            'IDEMPOTENCY_CONFLICT',
          );
        }
        return res.status(200).json({ id: existing.id, idempotent: true });
      }
    }

    // Verify sender belongs to this user
    const sender = await prisma.sender.findFirst({
      where: { id: input.senderId, userId: user.id },
    });
    if (!sender) throw createError('Sender not found', 404, 'SENDER_NOT_FOUND');

    const startTime = input.startTime ?? new Date();
    const hash = payloadHash(input);

    const { campaign, emails } = await prisma.$transaction(async (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => {
      const campaign = await tx.campaign.create({
        data: {
          userId: user.id,
          senderId: input.senderId,
          subject: input.subject,
          bodyHtml: input.bodyHtml,
          startTime,
          delaySeconds: input.delaySeconds,
          hourlyLimit: input.hourlyLimit,
          idempotencyKey: idempotencyKey ?? null,
          payloadHash: hash,
        },
      });

      // Build all email rows with computed scheduledAt
      const emailData = input.recipients.map((recipient, i) => ({
        campaignId: campaign.id,
        userId: user.id,
        senderId: input.senderId,
        recipient,
        subject: input.subject,
        scheduledAt: new Date(startTime.getTime() + i * input.delaySeconds * 1000),
        // enqueuedAt left null — stamped after BullMQ confirms
      }));

      await tx.email.createMany({ data: emailData });

      const emails = await tx.email.findMany({
        where: { campaignId: campaign.id },
        orderBy: { scheduledAt: 'asc' },
      });

      return { campaign, emails };
    });

    for (let i = 0; i < emails.length; i += ENQUEUE_CHUNK_SIZE) {
      const chunk = emails.slice(i, i + ENQUEUE_CHUNK_SIZE);
      const now = Date.now();

      const jobs = chunk.map((email: { id: string; scheduledAt: Date }) => ({
        name: 'send-email',
        data: { emailId: email.id },
        opts: {
          jobId: email.id, // deterministic — deduplicates re-enqueue
          delay: Math.max(0, email.scheduledAt.getTime() - now),
        },
      }));

      let enqueued = false;
      for (let attempt = 1; attempt <= ENQUEUE_RETRY_ATTEMPTS; attempt++) {
        try {
          await emailQueue.addBulk(jobs);
          enqueued = true;
          break;
        } catch (err) {
          logger.warn(
            `addBulk chunk ${i / ENQUEUE_CHUNK_SIZE + 1} attempt ${attempt} failed`,
            (err as Error).message,
          );
          if (attempt < ENQUEUE_RETRY_ATTEMPTS) await sleep(ENQUEUE_RETRY_DELAY_MS * attempt);
        }
      }

      if (enqueued) {
        // Stamp enqueuedAt only after confirmed success
        await prisma.email.updateMany({
          where: { id: { in: chunk.map((e) => e.id) } },
          data: { enqueuedAt: new Date() },
        });
        logger.info(`Chunk enqueued and stamped: ${chunk.length} emails`);
      } else {
        // Leave enqueuedAt = null — reconciler will recover these rows
        logger.warn(`Chunk failed all retries — leaving ${chunk.length} emails for reconciler`);
      }
    }

    indexEmails(emails).catch((err: Error) =>
      logger.warn('ES indexing failed (will be repaired by reindex)', err.message),
    );

    res.status(201).json({ id: campaign.id, emailCount: emails.length });
  } catch (err) {
    next(err);
  }
}
