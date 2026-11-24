import { env } from './config/env';
import { logger } from './lib/logger';
import { redis } from './lib/redis';
import { prisma } from './lib/prisma';
import { startEmailWorker } from './queue/emailWorker';
import { startReconcileLoop } from './queue/reconcile';

async function main() {
  if (redis.status === 'wait') {
    await redis.connect();
  }

  const worker = startEmailWorker();
  startReconcileLoop();

  logger.info(`Worker started (concurrency=${env.WORKER_CONCURRENCY})`);

  async function shutdown(signal: string) {
    logger.info(`${signal} received — closing worker`);
    await worker.close();
    await prisma.$disconnect();
    redis.disconnect();
    process.exit(0);
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err) => {
  logger.error('Fatal worker startup error', err);
  process.exit(1);
});
