import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth, getUser } from '../../middleware/auth';
import { prisma } from '../../lib/prisma';

export const statsRouter = Router();

statsRouter.get('/', requireAuth, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const { id: userId } = getUser(req);
    const [scheduled, sent, failed] = await Promise.all([
      prisma.email.count({ where: { userId, status: 'scheduled' } }),
      prisma.email.count({ where: { userId, status: 'sent' } }),
      prisma.email.count({ where: { userId, status: 'failed' } }),
    ]);
    res.json({ scheduled, sent, failed });
  } catch (err) {
    next(err);
  }
});
