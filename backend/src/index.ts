import { app } from './server';
import { env } from './config/env';
import { logger } from './lib/logger';
import { redis } from './lib/redis';
import { prisma } from './lib/prisma';
import { ensureEmailIndex } from './search/indexer';
import { runBootReconcile, startReconcileLoop } from './queue/reconcile';
import { startEmailWorker } from './queue/emailWorker';
import type { Worker } from 'bullmq';

let worker: Worker | null = null;

async function main() {
  // Connect Redis if not already connecting/connected
  if (redis.status === 'wait') {
    await redis.connect();
  }

  // Ensure ES index exists
  await ensureEmailIndex();

  // Boot reconcile: re-enqueue anything that fell through on previous run
  await runBootReconcile();

  // Optional single-process mode for free PaaS tiers (e.g. Render Free Web Service)
  if (env.RUN_WORKER_IN_PROCESS) {
    worker = startEmailWorker();
    startReconcileLoop();
    logger.info(`In-process worker started (concurrency=${env.WORKER_CONCURRENCY})`);
  }

  app.listen(env.PORT, () => {
    logger.info(`API server listening on http://localhost:${env.PORT}`);
  });
}

main().catch((err) => {
  logger.error('Fatal startup error', err);
  process.exit(1);
});

async function shutdown(signal: string) {
  logger.info(`${signal} received — shutting down gracefully`);
  if (worker) {
    await worker.close();
  }
  await prisma.$disconnect();
  redis.disconnect();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
