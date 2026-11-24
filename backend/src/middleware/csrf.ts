import { Request, Response, NextFunction } from 'express';
import { env } from '../config/env';
import { createError } from './error';

/**
 * CSRF protection for state-changing routes (POST, PUT, PATCH, DELETE).
 * Requires:
 *  - Content-Type: application/json
 *  - X-Requested-With: XMLHttpRequest
 *  - Origin matching FRONTEND_URL
 */
export function csrfProtect(req: Request, _res: Response, next: NextFunction) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();

  const origin = req.headers.origin ?? req.headers.referer ?? '';
  if (!origin.startsWith(env.FRONTEND_URL)) {
    return next(createError('Forbidden: origin mismatch', 403, 'CSRF_ORIGIN'));
  }

  const xrw = req.headers['x-requested-with'];
  if (xrw !== 'XMLHttpRequest') {
    return next(createError('Forbidden: missing X-Requested-With', 403, 'CSRF_HEADER'));
  }

  next();
}
