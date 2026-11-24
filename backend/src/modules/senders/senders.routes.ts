import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import * as ctrl from './senders.controller';

export const sendersRouter = Router();

sendersRouter.use(requireAuth);
sendersRouter.get('/', ctrl.listSenders);
sendersRouter.post('/', ctrl.createSender);
