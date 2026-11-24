import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import session from 'express-session';

import { env } from './config/env';
import { redis } from './lib/redis';
import { IoRedisSessionStore } from './lib/sessionStore';
import { errorHandler } from './middleware/error';
import { csrfProtect } from './middleware/csrf';

// Route modules (stubbed; each will be filled out in its phase)
import { authRouter } from './modules/auth/auth.routes';
import { usersRouter } from './modules/users/users.routes';
import { sendersRouter } from './modules/senders/senders.routes';
import { campaignsRouter } from './modules/campaigns/campaigns.routes';
import { emailsRouter } from './modules/emails/emails.routes';
import { statsRouter } from './modules/emails/stats.routes';
import { slackRouter } from './modules/slack/slack.routes';

// Bull Board
import { createBullBoard } from '@bull-board/api';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ExpressAdapter } from '@bull-board/express';
import { emailQueue } from './lib/queue';

const app = express();

if (env.NODE_ENV === 'production') {
  // Required behind Render's TLS proxy so secure session cookies are set.
  app.set('trust proxy', 1);
}

app.use(
  helmet({
    contentSecurityPolicy: false, // relaxed for Bull Board UI
  }),
);

app.use(
  cors({
    origin: env.FRONTEND_URL,
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'X-Requested-With', 'Idempotency-Key'],
  }),
);

app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

app.use(
  session({
    store: new IoRedisSessionStore(redis),
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  }),
);

app.use(csrfProtect);

const serverAdapter = new ExpressAdapter();
serverAdapter.setBasePath('/admin/queues');

createBullBoard({
  queues: [new BullMQAdapter(emailQueue)],
  serverAdapter,
});

app.use('/admin/queues', (req, res, next) => {
  const authHeader = req.headers.authorization ?? '';
  const [type, encoded] = authHeader.split(' ');
  if (type !== 'Basic' || !encoded) {
    res.set('WWW-Authenticate', 'Basic realm="Bull Board"');
    return res.status(401).send('Unauthorized');
  }
  const [user, pass] = Buffer.from(encoded, 'base64').toString().split(':');
  if (user !== env.BULL_BOARD_USER || pass !== env.BULL_BOARD_PASS) {
    res.set('WWW-Authenticate', 'Basic realm="Bull Board"');
    return res.status(401).send('Unauthorized');
  }
  next();
});

app.use('/admin/queues', serverAdapter.getRouter());

app.use('/auth', authRouter);
app.use('/api/me', usersRouter);
app.use('/api/senders', sendersRouter);
app.use('/api/campaigns', campaignsRouter);
app.use('/api/emails', emailsRouter);
app.use('/api/stats', statsRouter);
app.use('/api/slack', slackRouter);

app.get('/health', (_req, res) => res.json({ ok: true }));

app.use(errorHandler);

export { app };
