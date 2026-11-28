import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize.js';

export const publicStatusResponseSchema = z.object({
  currentCompany: z.string(),
  currentRole: z.string(),
  openToWork: z.boolean(),
  openToWorkText: z.string(),
  updatedAt: z.string(),
});

export const updateStatusBodySchema = z
  .object({
    currentCompany: z
      .string()
      .trim()
      .min(1, 'currentCompany is required')
      .max(120, 'currentCompany must be at most 120 characters')
      .transform(sanitizePlainText),
    currentRole: z
      .string()
      .trim()
      .min(1, 'currentRole is required')
      .max(120, 'currentRole must be at most 120 characters')
      .transform(sanitizePlainText),
    openToWorkText: z
      .string()
      .trim()
      .min(1, 'openToWorkText is required')
      .max(300, 'openToWorkText must be at most 300 characters')
      .transform(sanitizePlainText),
  })
  .strict();

export const toggleOpenToWorkBodySchema = z
  .object({
    openToWork: z.boolean(),
  })
  .strict();
