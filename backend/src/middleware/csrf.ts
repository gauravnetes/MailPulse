import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { createError } from './error';

/**
 * CSRF protection for state-changing routes (POST, PUT, PATCH, DELETE).
 * Requires X-Requested-With: XMLHttpRequest and a matching Origin/Referer
 * (or matching X-Forwarded-Host when proxied through Vercel).
 */
export function csrfProtect(req: Request, _res: Response, next: NextFunction) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();

  const xrw = req.headers['x-requested-with'];
  if (xrw !== 'XMLHttpRequest') {
    return next(createError('Forbidden: missing X-Requested-With', 403, 'CSRF_HEADER'));
  }

  const allowedOrigin = env.FRONTEND_URL.replace(/\/+$/, '');
  const origin = (req.headers.origin ?? req.headers.referer ?? '').replace(/\/+$/, '');
  const forwardedHost = req.headers['x-forwarded-host'];
  const forwardedOrigin = forwardedHost ? `https://${String(forwardedHost).split(',')[0].trim()}` : '';

  const originMatches =
    (origin && (origin.startsWith(allowedOrigin) || (forwardedOrigin && origin.startsWith(forwardedOrigin)))) ||
    (!origin && forwardedOrigin === allowedOrigin);

  if (!originMatches) {
    return next(createError('Forbidden: origin mismatch', 403, 'CSRF_ORIGIN'));
  }

  next();
}
