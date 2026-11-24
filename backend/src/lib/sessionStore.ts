import session from 'express-session';
import type IORedis from 'ioredis';

const PREFIX = 'sess:';
const DEFAULT_TTL_SEC = 7 * 24 * 60 * 60; // 7 days

/**
 * Lightweight express-session Store backed by our existing ioredis client.
 * Avoids ESM-only connect-redis CJS interop issues.
 */
export class IoRedisSessionStore extends session.Store {
  constructor(private readonly client: IORedis) {
    super();
  }

  private ttl(sess: session.SessionData): number {
    if (sess.cookie?.expires) {
      const ms = new Date(sess.cookie.expires).getTime() - Date.now();
      return Math.max(1, Math.ceil(ms / 1000));
    }
    return sess.cookie?.maxAge ? Math.ceil(sess.cookie.maxAge / 1000) : DEFAULT_TTL_SEC;
  }

  get(sid: string, cb: (err?: any, session?: session.SessionData | null) => void): void {
    this.client
      .get(PREFIX + sid)
      .then((raw) => {
        if (!raw) return cb(null, null);
        cb(null, JSON.parse(raw));
      })
      .catch((err) => cb(err));
  }

  set(sid: string, sess: session.SessionData, cb?: (err?: any) => void): void {
    const data = JSON.stringify(sess);
    this.client
      .set(PREFIX + sid, data, 'EX', this.ttl(sess))
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  destroy(sid: string, cb?: (err?: any) => void): void {
    this.client
      .del(PREFIX + sid)
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }

  touch(sid: string, sess: session.SessionData, cb?: (err?: any) => void): void {
    this.client
      .expire(PREFIX + sid, this.ttl(sess))
      .then(() => cb?.())
      .catch((err) => cb?.(err));
  }
}
