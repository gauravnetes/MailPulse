import { z } from 'zod';

export const createCampaignSchema = z.object({
  senderId: z.string().min(1),
  subject: z.string().min(1).max(998),
  bodyHtml: z.string().min(1),
  recipients: z.array(z.string().email()).min(1).max(10000),
  startTime: z.coerce.date().optional(), // defaults to now if omitted
  delaySeconds: z.coerce.number().int().nonnegative().default(0),
  hourlyLimit: z.coerce.number().int().positive().default(200),
  idempotencyKey: z.string().max(255).optional(),
});

export type CreateCampaignInput = z.infer<typeof createCampaignSchema>;
