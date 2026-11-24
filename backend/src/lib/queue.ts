import { Queue } from 'bullmq';
import { redis } from './redis';
import { env } from '../config/env';

export const EMAIL_QUEUE_NAME = 'email-send';

export const emailQueue = new Queue(EMAIL_QUEUE_NAME, {
  connection: redis,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000,
    },
    removeOnComplete: false, // keep completed jobs for ID-deduplication guard
    removeOnFail: false,     // keep failed jobs for reconciler's job.retry() path
  },
});

console.log(`[queue] "${EMAIL_QUEUE_NAME}" initialised`);
