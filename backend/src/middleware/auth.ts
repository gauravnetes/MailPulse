import { Request, Response, NextFunction } from 'express';
import { createError } from './error';
import { prisma } from '../lib/prisma';
import { env } from '../config/env';

let devUserEnsured = false;

async function ensureDevUser() {
  if (devUserEnsured) return;
  await prisma.user.upsert({
    where: { id: 'dev-user-id' },
    update: {},
    create: {
      id: 'dev-user-id',
      googleId: 'dev-google-id',
      email: 'dev@example.com',
      name: 'Dev User',
      avatarUrl: null,
    },
  });
  devUserEnsured = true;
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const user = (req.session as any)?.user;

  if (!user) {
    if (env.DEV_AUTH_BYPASS && env.NODE_ENV !== 'production') {
      try {
        await ensureDevUser();
        (req as any).user = {
          id: 'dev-user-id',
          email: 'dev@example.com',
          name: 'Dev User',
          avatarUrl: null,
        };
        return next();
      } catch (err) {
        return next(err);
      }
    }
    return next(createError('Unauthorized', 401, 'UNAUTHORIZED'));
  }

  (req as any).user = user;
  next();
}

export function getUser(req: Request) {
  return (req as any).user as { id: string; email: string; name: string; avatarUrl: string | null };
}
