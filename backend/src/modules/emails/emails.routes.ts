import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import * as ctrl from './emails.controller';

export const emailsRouter = Router();

emailsRouter.use(requireAuth);
emailsRouter.get('/', ctrl.listEmails);
emailsRouter.get('/search', ctrl.searchEmails);
emailsRouter.get('/:id', ctrl.getEmail);
