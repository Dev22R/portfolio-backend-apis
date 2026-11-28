import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize.js';

const uuidSchema = z.string().uuid('Must be a valid UUID');

const dateFilterSchema = z
  .string()
  .datetime({ offset: true })
  .or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/))
  .optional();

const booleanQuerySchema = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true')
  .optional();

export const trackPageviewBodySchema = z
  .object({
    path: z.string().trim().min(1, 'path is required').max(500),
    title: z
      .string()
      .trim()
      .max(200)
      .transform(sanitizePlainText)
      .optional()
      .default(''),
    referrer: z
      .string()
      .trim()
      .max(500)
      .transform(sanitizePlainText)
      .optional()
      .default(''),
    sessionId: uuidSchema.optional(),
    visitorId: uuidSchema.optional(),
    screenWidth: z.number().int().min(0).max(20000).optional(),
    screenHeight: z.number().int().min(0).max(20000).optional(),
    language: z.string().trim().max(35).transform(sanitizePlainText).optional().default(''),
    timezone: z.string().trim().max(64).transform(sanitizePlainText).optional().default(''),
    utm_source: z.string().trim().max(100).transform(sanitizePlainText).optional().default(''),
    utm_medium: z.string().trim().max(100).transform(sanitizePlainText).optional().default(''),
    utm_campaign: z.string().trim().max(100).transform(sanitizePlainText).optional().default(''),
    consent: z.boolean().optional(),
  })
  .strict();

export const trackHeartbeatBodySchema = z
  .object({
    sessionId: uuidSchema,
    path: z.string().trim().min(1).max(500),
    durationSeconds: z.number(),
  })
  .strict();

export const trackResponseSchema = z.object({
  success: z.literal(true),
});

export const analyticsDateRangeQuerySchema = z
  .object({
    from: dateFilterSchema,
    to: dateFilterSchema,
  })
  .strict();

export const analyticsPagesQuerySchema = z
  .object({
    from: dateFilterSchema,
    to: dateFilterSchema,
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .strict();

export const analyticsVisitorsQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    country: z.string().trim().max(64).optional(),
    deviceType: z.enum(['mobile', 'tablet', 'desktop', 'unknown']).optional(),
    browser: z.string().trim().max(64).optional(),
    isBot: booleanQuerySchema,
    from: dateFilterSchema,
    to: dateFilterSchema,
    search: z.string().trim().max(100).optional(),
  })
  .strict();

export const analyticsVisitorParamsSchema = z
  .object({
    visitorId: uuidSchema,
  })
  .strict();

export const analyticsSourcesQuerySchema = z
  .object({
    from: dateFilterSchema,
    to: dateFilterSchema,
    limit: z.coerce.number().int().min(1).max(50).default(10),
  })
  .strict();
