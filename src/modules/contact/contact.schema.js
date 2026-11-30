import { z } from 'zod';
import { DISPOSABLE_EMAIL_DOMAINS } from '../../config/constants.js';
import { sanitizePlainText } from '../../utils/sanitize.js';

export const contactBodySchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Name is required')
      .max(80, 'Name must be at most 80 characters')
      .transform(sanitizePlainText)
      .refine((v) => v.length >= 1, 'Name is required'),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .max(254, 'Email must be at most 254 characters')
      .email('Please provide a valid email address')
      .refine((v) => !/[\r\n\0]/.test(v), 'Invalid email address')
      .refine((v) => {
        const domain = v.split('@')[1]?.toLowerCase() ?? '';
        return domain.length > 0 && !DISPOSABLE_EMAIL_DOMAINS.has(domain);
      }, 'Disposable email addresses are not allowed'),
    subject: z
      .string()
      .trim()
      .max(120, 'Subject must be at most 120 characters')
      .transform(sanitizePlainText)
      .optional()
      .default(''),
    message: z
      .string()
      .trim()
      .min(1, 'Message is required')
      .max(2000, 'Message must be at most 2000 characters')
      .transform(sanitizePlainText)
      .refine((v) => v.length >= 1, 'Message is required'),
    website: z.string().max(200).optional().default(''),
  })
  .strict();

export const contactResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export const adminMessagesQuerySchema = z
  .object({
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    status: z.enum(['new', 'read', 'archived']).optional(),
    search: z.string().trim().max(100).optional(),
    from: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
    to: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)).optional(),
  })
  .strict();

export const adminMessageItemSchema = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  subject: z.string(),
  message: z.string(),
  status: z.enum(['new', 'read', 'archived']),
  readAt: z.string().nullable().optional(),
  confirmationEmail: z.enum(['pending', 'sent', 'failed', 'skipped']),
  emailStatus: z.string().optional(),
  pushNotification: z.enum(['pending', 'sent', 'failed', 'skipped']),
  userAgent: z.string(),
  createdAt: z.string(),
});

export const adminMessagesResponseSchema = z.object({
  data: z.array(adminMessageItemSchema),
  pagination: z.object({
    page: z.number(),
    limit: z.number(),
    total: z.number(),
    totalPages: z.number(),
  }),
  meta: z.object({
    unreadCount: z.number(),
  }),
});

const objectIdStringSchema = z
  .string()
  .trim()
  .regex(/^[a-f\d]{24}$/i, 'Invalid message ID');

export const adminMessageIdQuerySchema = z
  .object({
    id: objectIdStringSchema,
  })
  .strict();

export const adminMessageBulkIdsBodySchema = z
  .object({
    ids: z
      .array(objectIdStringSchema)
      .min(1, 'At least 1 message ID is required')
      .max(100, 'At most 100 message IDs are allowed')
      .transform((ids) => [...new Set(ids)]),
  })
  .strict();

export const adminDeleteAllMessagesQuerySchema = z
  .object({
    confirm: z.literal('DELETE_ALL'),
  })
  .strict();

export const adminSingleReadResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.string(),
    status: z.literal('read'),
  }),
});

export const adminBulkReadResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    requested: z.number(),
    matched: z.number(),
    modified: z.number(),
    alreadyRead: z.number(),
    notFound: z.array(z.string()),
    unreadCount: z.number(),
  }),
});

export const adminAllReadResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    modified: z.number(),
    unreadCount: z.number(),
  }),
});

export const adminSingleDeleteResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    id: z.string(),
    deleted: z.literal(true),
  }),
});

export const adminBulkDeleteResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    requested: z.number(),
    deleted: z.number(),
    notFound: z.array(z.string()),
    unreadCount: z.number(),
  }),
});

export const adminAllDeleteResponseSchema = z.object({
  success: z.literal(true),
  data: z.object({
    deleted: z.number(),
    unreadCount: z.literal(0),
  }),
});
