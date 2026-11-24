import { Request, Response, NextFunction } from 'express';
import { getUser } from '../../middleware/auth';
import { prisma } from '../../lib/prisma';
import { encrypt, decrypt } from '../../lib/crypto';
import nodemailer from 'nodemailer';
import { createError } from '../../middleware/error';

export async function listSenders(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: userId } = getUser(req);
    const senders = await prisma.sender.findMany({
      where: { userId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, email: true, smtpHost: true, smtpPort: true, smtpUser: true, createdAt: true },
    });
    res.json(senders);
  } catch (err) {
    next(err);
  }
}

export async function createSender(req: Request, res: Response, next: NextFunction) {
  try {
    const { id: userId } = getUser(req);

    // Create an Ethereal test account on demand
    const testAccount = await nodemailer.createTestAccount();

    const sender = await prisma.sender.create({
      data: {
        userId,
        email: testAccount.user,
        smtpHost: testAccount.smtp.host,
        smtpPort: testAccount.smtp.port,
        smtpUser: testAccount.user,
        smtpPassEnc: encrypt(testAccount.pass),
      },
      select: { id: true, email: true, smtpHost: true, smtpPort: true, smtpUser: true, createdAt: true },
    });

    res.status(201).json(sender);
  } catch (err) {
    next(err);
  }
}

/** Returns a Nodemailer transporter for a given sender row (decrypts password). */
export async function getSenderTransport(senderId: string, userId: string) {
  const sender = await prisma.sender.findFirst({ where: { id: senderId, userId } });
  if (!sender) throw createError('Sender not found', 404, 'SENDER_NOT_FOUND');

  const pass = decrypt(sender.smtpPassEnc);
  const transport = nodemailer.createTransport({
    host: sender.smtpHost,
    port: sender.smtpPort,
    secure: sender.smtpPort === 465,
    auth: { user: sender.smtpUser, pass },
  });

  return { transport, sender };
}
