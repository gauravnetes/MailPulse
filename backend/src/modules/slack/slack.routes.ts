import { Router, Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import https from 'https';
import { requireAuth, getUser } from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import { redis } from '../../lib/redis';
import { encrypt } from '../../lib/crypto';
import { env } from '../../config/env';
import { createError } from '../../middleware/error';
import { createLogger } from '../../lib/logger';

const logger = createLogger('slack');
export const slackRouter = Router();

slackRouter.get('/status', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: userId } = getUser(req);
    const integration = await prisma.slackIntegration.findUnique({
      where: { userId },
      select: { channel: true, teamName: true, lastNotifiedAt: true },
    });
    res.json({ connected: !!integration, ...(integration ?? {}) });
  } catch (err) {
    next(err);
  }
});

slackRouter.get('/connect', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: userId } = getUser(req);
    const state = crypto.randomBytes(16).toString('hex');
    (req.session as any).slackState = state;
    // Also store state -> userId in Redis (5m TTL) so OAuth callbacks via HTTPS tunnels
    // (e.g. cloudflared/ngrok on a different host than localhost) still resolve the user.
    await redis.set(`slack-oauth:${state}`, userId, 'EX', 300);

    const params = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      scope: 'incoming-webhook',
      redirect_uri: env.SLACK_REDIRECT_URI,
      state,
    });

    res.redirect(`https://slack.com/oauth/v2/authorize?${params}`);
  } catch (err) {
    next(err);
  }
});

slackRouter.get('/callback', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { code, state, error } = req.query as Record<string, string>;

    if (error) throw createError(`Slack OAuth error: ${error}`, 400, 'SLACK_OAUTH_ERROR');
    if (!state) throw createError('Missing Slack OAuth state', 403, 'SLACK_STATE_MISMATCH');

    const savedState = (req.session as any)?.slackState;
    if (req.session) delete (req.session as any).slackState;

    const redisKey = `slack-oauth:${state}`;
    const redisUserId = await redis.get(redisKey);
    if (redisUserId) await redis.del(redisKey);

    const sessionUserId = (req.session as any)?.user?.id;
    const userId = sessionUserId && savedState === state ? sessionUserId : redisUserId;

    if (!userId) {
      throw createError('Slack OAuth state mismatch or expired', 403, 'SLACK_STATE_MISMATCH');
    }

    const tokenData = await exchangeSlackCode(code, env.SLACK_REDIRECT_URI);
    const webhookUrl = tokenData.incoming_webhook?.url;
    const channel = tokenData.incoming_webhook?.channel ?? '';
    const teamName = tokenData.team?.name ?? '';

    if (!webhookUrl) throw createError('No webhook URL in Slack response', 400, 'NO_WEBHOOK');

    await prisma.slackIntegration.upsert({
      where: { userId },
      update: { webhookUrlEnc: encrypt(webhookUrl), channel, teamName },
      create: { userId, webhookUrlEnc: encrypt(webhookUrl), channel, teamName },
    });

    logger.info(`Slack connected for user ${userId}`);
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack=connected`);
  } catch (err) {
    next(err);
  }
});

slackRouter.delete('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: userId } = getUser(req);
    await prisma.slackIntegration.deleteMany({ where: { userId } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

async function exchangeSlackCode(code: string, redirectUri: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: redirectUri,
    }).toString();

    const options = {
      hostname: 'slack.com',
      path: '/api/oauth.v2.access',
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Content-Length': Buffer.byteLength(body),
      },
    };

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => {
        data += chunk;
      });
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          if (!parsed.ok) reject(new Error(`Slack API error: ${parsed.error}`));
          else resolve(parsed);
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(body);
    req.end();
  });
}
