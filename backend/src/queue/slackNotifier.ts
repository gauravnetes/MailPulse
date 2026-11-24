import { redis } from '../lib/redis';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';
import { createLogger } from '../lib/logger';
import https from 'https';
import http from 'http';

const logger = createLogger('slack-notifier');

/**
 * Fires a Slack notification when a sender's hourly limit is hit.
 * Uses SET NX for atomic per-sender-per-window deduplication.
 * Non-blocking: errors never affect email job processing.
 */
export async function notifySenderLimitHit(params: {
  senderId: string;
  senderEmail: string;
  userId: string;
}): Promise<void> {
  const { senderId, senderEmail, userId } = params;

  // Dedupe key: one notification per sender per window
  const window = Math.floor(Date.now() / env.RATE_LIMIT_WINDOW_MS);
  const dedupeKey = `slack-notified:${senderId}:${window}`;
  const ttlMs = env.RATE_LIMIT_WINDOW_MS * 2;

  const acquired = await redis.set(dedupeKey, '1', 'PX', ttlMs, 'NX');
  if (!acquired) {
    logger.debug(`Slack dedupe: already notified for sender ${senderId} in this window`);
    return; // Another worker already sent the notification
  }

  try {
    const integration = await prisma.slackIntegration.findUnique({ where: { userId } });
    if (!integration) return; // No Slack connected — nothing to do

    const { decrypt } = await import('../lib/crypto');
    const webhookUrl = decrypt(integration.webhookUrlEnc);

    const message = JSON.stringify({
      text: `⚠️ Rate limit reached for sender *${senderEmail}*.\nAll emails will be rescheduled to the next window.`,
    });

    await postWebhook(webhookUrl, message);

    // Update lastNotifiedAt for audit visibility (not used for dedupe)
    await prisma.slackIntegration.update({
      where: { userId },
      data: { lastNotifiedAt: new Date() },
    });

    logger.info(`Slack notification sent for sender ${senderId}`);
  } catch (err) {
    // On failure, delete the dedupe key so the next limit hit can retry
    await redis.del(dedupeKey).catch(() => {});
    logger.warn(`Slack notification failed for sender ${senderId}`, (err as Error).message);
  }
}

function postWebhook(url: string, body: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === 'https:' ? https : http;
    const options = {
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.pathname + parsed.search,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 5000,
    };

    const req = lib.request(options, (res) => {
      res.resume(); // drain the response
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve();
      } else {
        reject(new Error(`Slack webhook returned HTTP ${res.statusCode}`));
      }
    });

    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Slack webhook timed out')); });
    req.write(body);
    req.end();
  });
}
