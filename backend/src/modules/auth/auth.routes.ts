import { Router, Request, Response, NextFunction } from 'express';
import { OAuth2Client } from 'google-auth-library';
import crypto from 'crypto';
import { env } from '../../config/env';
import { prisma } from '../../lib/prisma';
import { createError } from '../../middleware/error';
import { requireAuth, getUser } from '../../middleware/auth';
import { createLogger } from '../../lib/logger';

const logger = createLogger('auth');
export const authRouter = Router();

const oauthClient = new OAuth2Client(
  env.GOOGLE_CLIENT_ID,
  env.GOOGLE_CLIENT_SECRET,
  env.GOOGLE_REDIRECT_URI,
);

const SCOPES = [
  'https://www.googleapis.com/auth/userinfo.profile',
  'https://www.googleapis.com/auth/userinfo.email',
];

authRouter.get('/google', (req: Request, res: Response) => {
  const state = crypto.randomBytes(16).toString('hex');
  (req.session as any).oauthState = state;

  const url = oauthClient.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    state,
    prompt: 'select_account',
  });

  res.redirect(url);
});

authRouter.get('/google/callback', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { code, state, error } = req.query as Record<string, string>;

    if (error) throw createError(`OAuth error: ${error}`, 400, 'OAUTH_ERROR');

    const savedState = (req.session as any).oauthState;
    delete (req.session as any).oauthState;

    if (!state || state !== savedState) {
      throw createError('OAuth state mismatch', 403, 'OAUTH_STATE_MISMATCH');
    }

    const { tokens } = await oauthClient.getToken(code);
    oauthClient.setCredentials(tokens);

    const ticket = await oauthClient.verifyIdToken({
      idToken: tokens.id_token!,
      audience: env.GOOGLE_CLIENT_ID,
    });
    const payload = ticket.getPayload();
    if (!payload) throw createError('Invalid ID token', 400, 'INVALID_TOKEN');

    const { sub: googleId, email, name, picture: avatarUrl } = payload;
    if (!googleId || !email) throw createError('Missing user info from Google', 400, 'MISSING_INFO');

    const user = await prisma.user.upsert({
      where: { googleId },
      update: { email, name: name ?? email, avatarUrl: avatarUrl ?? null },
      create: { googleId, email, name: name ?? email, avatarUrl: avatarUrl ?? null },
    });

    // Provision two default Ethereal senders on first login so the Compose dropdown works immediately.
    const senderCount = await prisma.sender.count({ where: { userId: user.id } });
    if (senderCount === 0) {
      const nodemailer = await import('nodemailer');
      const { encrypt } = await import('../../lib/crypto');
      for (let i = 0; i < 2; i++) {
        const acc = await nodemailer.createTestAccount();
        await prisma.sender.create({
          data: {
            userId: user.id,
            email: acc.user,
            smtpHost: acc.smtp.host,
            smtpPort: acc.smtp.port,
            smtpUser: acc.user,
            smtpPassEnc: encrypt(acc.pass),
          },
        });
      }
      logger.info(`Seeded 2 Ethereal senders for new user ${user.id}`);
    }

    (req.session as any).user = {
      id: user.id,
      email: user.email,
      name: user.name,
      avatarUrl: user.avatarUrl,
    };

    req.session.save((saveErr) => {
      if (saveErr) return next(saveErr);
      res.redirect(`${env.FRONTEND_URL}/dashboard`);
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (req: Request, res: Response) => {
  req.session?.destroy(() => {});
  res.json({ ok: true });
});

authRouter.get('/me', requireAuth, (req: Request, res: Response) => {
  res.json(getUser(req));
});
