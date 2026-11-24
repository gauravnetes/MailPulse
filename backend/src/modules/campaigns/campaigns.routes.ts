import { Router } from 'express';
import { requireAuth } from '../../middleware/auth';
import { validate } from '../../middleware/validate';
import { createCampaignSchema } from './campaigns.schema';
import * as ctrl from './campaigns.controller';

export const campaignsRouter = Router();

campaignsRouter.use(requireAuth);
campaignsRouter.post('/', validate(createCampaignSchema), ctrl.createCampaign);
