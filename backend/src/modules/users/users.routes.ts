import { Router } from 'express';
import { requireAuth, getUser } from '../../middleware/auth';

export const usersRouter = Router();

usersRouter.get('/', requireAuth, (req, res) => {
  res.json(getUser(req));
});
