import { z } from 'zod';

const dateFilterSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .optional();

// Do NOT use .strict() on provider webhook payload because Brevo may add fields
export const brevoEventSchema = z.object({
  event: z.string().trim().min(1).max(64),
  email: z.string().trim().max(254).optional(),
  'message-id': z.string().trim().max(300).optional(),
  messageId: z.string().trim().max(300).optional(),
  tag: z.string().max(500).optional(),
  tags: z.array(z.string().max(200)).optional(),
  ts_event: z.coerce.number().optional(),
  ts: z.coerce.number().optional(),
  ts_epoch: z.coerce.number().optional(),
  date: z.string().max(100).optional(),
  reason: z.string().max(500).optional(),
});

export const brevoWebhookBodySchema = z.union([
  brevoEventSchema,
  z.array(brevoEventSchema).min(1).max(200),
]);

export const adminEmailsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    type: z.enum(['contact_confirmation', 'admin_otp']).optional(),
    status: z
      .enum([
        'queued',
        'sent',
        'delivered',
        'deferred',
        'soft_bounce',
        'hard_bounce',
        'blocked',
        'spam',
        'invalid',
        'failed',
        'skipped',
      ])
      .optional(),
    search: z.string().trim().max(100).optional(),
    from: dateFilterSchema,
    to: dateFilterSchema,
  })
  .strict();

export const adminEmailStatsQuerySchema = z
  .object({
    from: dateFilterSchema,
    to: dateFilterSchema,
  })
  .strict();

export const adminEmailParamsSchema = z
  .object({
    id: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid email log ID'),
  })
  .strict();
