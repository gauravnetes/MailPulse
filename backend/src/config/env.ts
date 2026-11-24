import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  FRONTEND_URL: z.string().url(),

  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  ELASTICSEARCH_URL: z.string().url(),

  SESSION_SECRET: z.string().min(16),
  ENCRYPTION_KEY: z.string().length(64), // 32 bytes hex-encoded

  GOOGLE_CLIENT_ID: z.string().default(''),
  GOOGLE_CLIENT_SECRET: z.string().default(''),
  GOOGLE_REDIRECT_URI: z.string().url().default('http://localhost:4000/auth/google/callback'),

  SLACK_CLIENT_ID: z.string().default(''),
  SLACK_CLIENT_SECRET: z.string().default(''),
  SLACK_REDIRECT_URI: z.string().default(''),

  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
  SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(15000),
  PROCESSING_LEASE_MS: z.coerce.number().int().positive().default(60000),
  RECONCILE_INTERVAL_MS: z.coerce.number().int().positive().default(30000),

  BULLMQ_LOCK_DURATION_MS: z.coerce.number().int().positive().default(30000),
  BULLMQ_STALLED_INTERVAL_MS: z.coerce.number().int().positive().default(30000),
  BULLMQ_MAX_STALLED_COUNT: z.coerce.number().int().nonnegative().default(1),

  MIN_DELAY_BETWEEN_EMAILS_MS: z.coerce.number().int().nonnegative().default(2000),
  MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().positive().default(200),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(3600000),

  BULL_BOARD_USER: z.string().default('admin'),
  BULL_BOARD_PASS: z.string().min(1),

  DEV_AUTH_BYPASS: z
    .preprocess((v) => v === 'true' || v === true, z.boolean())
    .default(false),

  RUN_WORKER_IN_PROCESS: z
    .preprocess((v) => v === 'true' || v === true, z.boolean())
    .default(false),
});

function parseEnv() {
  const result = envSchema.safeParse(process.env);
  if (!result.success) {
    console.error('❌  Invalid environment variables:');
    for (const issue of result.error.issues) {
      console.error(`   ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }

  const env = result.data;

  // Safety: refuse DEV_AUTH_BYPASS in production
  if (env.NODE_ENV === 'production' && env.DEV_AUTH_BYPASS) {
    console.error('❌  DEV_AUTH_BYPASS cannot be true in production');
    process.exit(1);
  }

  return env;
}

export const env = parseEnv();
export type Env = typeof env;
