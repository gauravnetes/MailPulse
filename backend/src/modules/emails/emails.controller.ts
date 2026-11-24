import { Request, Response, NextFunction } from 'express';
import { getUser } from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import { esClient, EMAIL_INDEX } from '../../lib/es';
import { createError } from '../../middleware/error';

export async function listEmails(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: userId } = getUser(req);
    const status = req.query.status as string | undefined;
    const page = Math.max(1, Number(req.query.page ?? 1));
    const limit = 20;

    const where: any = { userId };
    if (status === 'scheduled') {
      where.status = 'scheduled';
    } else if (status === 'sent') {
      where.status = { in: ['sent', 'failed'] };
    }

    const [total, emails] = await Promise.all([
      prisma.email.count({ where }),
      prisma.email.findMany({
        where,
        orderBy: { scheduledAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          recipient: true,
          subject: true,
          scheduledAt: true,
          sentAt: true,
          status: true,
          previewUrl: true,
          error: true,
          attempts: true,
        },
      }),
    ]);

    res.json({ data: emails, total, page, pages: Math.ceil(total / limit) });
  } catch (err) {
    next(err);
  }
}

export async function getEmail(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: userId } = getUser(req);
    const email = await prisma.email.findFirst({
      where: { id: String(req.params.id), userId },
      include: {
        campaign: {
          select: { bodyHtml: true, delaySeconds: true, hourlyLimit: true, startTime: true },
        },
        sender: {
          select: { id: true, email: true },
        },
      },
    });
    if (!email) throw createError('Email not found', 404, 'NOT_FOUND');
    res.json(email);
  } catch (err) {
    next(err);
  }
}

export async function searchEmails(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: userId } = getUser(req);
    const q = (req.query.q as string) ?? '';
    const status = req.query.status as string | undefined;

    const must: any[] = [
      { term: { userId } }, // owner filter — always applied server-side
    ];

    if (q) {
      const escaped = q.replace(/([*?\\])/g, '\\$1');
      must.push({
        bool: {
          should: [
            {
              multi_match: {
                query: q,
                fields: ['subject^2', 'recipient'],
                fuzziness: 'AUTO',
              },
            },
            {
              match_phrase_prefix: {
                subject: { query: q, boost: 2 },
              },
            },
            {
              wildcard: {
                recipient: { value: `*${escaped}*`, case_insensitive: true },
              },
            },
            {
              wildcard: {
                'subject.keyword': { value: `*${escaped}*`, case_insensitive: true },
              },
            },
          ],
          minimum_should_match: 1,
        },
      });
    }

    if (status) {
      must.push({ term: { status } });
    }

    const result = await esClient.search({
      index: EMAIL_INDEX,
      query: { bool: { must } },
      sort: [{ scheduledAt: { order: 'desc' } }],
      size: 50,
    });

    const hits = (result.hits.hits as any[]).map((h) => ({ id: h._id, ...h._source }));
    res.json({ data: hits, total: result.hits.total });
  } catch (err) {
    next(err);
  }
}
