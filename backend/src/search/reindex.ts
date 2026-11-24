import { prisma } from '../lib/prisma';
import { ensureEmailIndex, indexEmails } from './indexer';
import { createLogger } from '../lib/logger';

const logger = createLogger('reindex');

async function main() {
  await ensureEmailIndex();
  const batchSize = 500;
  let cursor: string | undefined;
  let total = 0;

  while (true) {
    const emails = await prisma.email.findMany({
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: 'asc' },
    });

    if (emails.length === 0) break;

    await indexEmails(emails);
    total += emails.length;
    cursor = emails[emails.length - 1].id;
    logger.info(`Reindexed ${total} emails so far...`);
  }

  logger.info(`Reindex complete: ${total} emails indexed.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  logger.error('Reindex failed', err);
  process.exit(1);
});
