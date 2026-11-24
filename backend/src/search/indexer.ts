import { esClient, EMAIL_INDEX } from '../lib/es';
import { createLogger } from '../lib/logger';

const logger = createLogger('indexer');

// Use plain objects instead of @prisma/client types (avoid generate dependency during typecheck)
interface EmailDoc {
  id: string;
  userId?: string | null;
  campaignId?: string | null;
  senderId?: string | null;
  recipient?: string | null;
  subject?: string | null;
  status?: string | null;
  scheduledAt?: Date | null;
  sentAt?: Date | null;
  messageId?: string | null;
  previewUrl?: string | null;
  error?: string | null;
  attempts?: number | null;
}

/** Ensure the emails index exists with the correct mapping. */
export async function ensureEmailIndex(): Promise<void> {
  try {
    const exists = await esClient.indices.exists({ index: EMAIL_INDEX });
    if (exists) return;

    await esClient.indices.create({
      index: EMAIL_INDEX,
      mappings: {
        properties: {
          userId: { type: 'keyword' },
          campaignId: { type: 'keyword' },
          senderId: { type: 'keyword' },
          recipient: { type: 'keyword' },
          subject: { type: 'text', fields: { keyword: { type: 'keyword' } } },
          status: { type: 'keyword' },
          scheduledAt: { type: 'date' },
          sentAt: { type: 'date' },
          messageId: { type: 'keyword' },
          previewUrl: { type: 'keyword' },
          error: { type: 'text' },
          attempts: { type: 'integer' },
        },
      },
    });
    logger.info(`Created Elasticsearch index "${EMAIL_INDEX}"`);
  } catch (err) {
    logger.warn('Failed to ensure ES index (non-fatal)', (err as Error).message);
  }
}

/** Index a single email document. */
export async function indexEmail(email: EmailDoc): Promise<void> {
  try {
    await esClient.index({
      index: EMAIL_INDEX,
      id: email.id,
      document: {
        userId: email.userId,
        campaignId: email.campaignId,
        senderId: email.senderId,
        recipient: email.recipient,
        subject: email.subject,
        status: email.status,
        scheduledAt: email.scheduledAt,
        sentAt: email.sentAt ?? null,
        messageId: email.messageId ?? null,
        previewUrl: email.previewUrl ?? null,
        error: email.error ?? null,
        attempts: email.attempts ?? 0,
      },
    });
  } catch (err) {
    logger.warn(`Failed to index email ${email.id}`, (err as Error).message);
  }
}

/** Bulk-index multiple emails. */
export async function indexEmails(emails: EmailDoc[]): Promise<void> {
  if (emails.length === 0) return;
  try {
    const operations = emails.flatMap((email) => [
      { index: { _index: EMAIL_INDEX, _id: email.id } },
      {
        userId: email.userId,
        campaignId: email.campaignId,
        senderId: email.senderId,
        recipient: email.recipient,
        subject: email.subject,
        status: email.status,
        scheduledAt: email.scheduledAt,
        sentAt: email.sentAt ?? null,
        messageId: email.messageId ?? null,
        previewUrl: email.previewUrl ?? null,
        error: email.error ?? null,
        attempts: email.attempts ?? 0,
      },
    ]);
    await esClient.bulk({ operations, refresh: false });
    logger.info(`Bulk-indexed ${emails.length} emails to ES`);
  } catch (err) {
    logger.warn('Bulk ES indexing failed', (err as Error).message);
    throw err; // Re-throw so callers can catch and log it as non-fatal
  }
}
