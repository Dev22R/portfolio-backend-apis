import { z } from 'zod';
import { sanitizePlainText } from '../../utils/sanitize.js';

const fcmTokenSchema = z
  .string()
  .trim()
  .min(20, 'Invalid FCM token')
  .max(4096, 'Invalid FCM token')
  .refine((v) => !/\s/.test(v), 'Invalid FCM token format');

export const registerDeviceBodySchema = z
  .object({
    token: fcmTokenSchema,
    deviceLabel: z
      .string()
      .trim()
      .max(100, 'deviceLabel must be at most 100 characters')
      .transform(sanitizePlainText)
      .optional(),
  })
  .strict();

export const unregisterDeviceBodySchema = z
  .object({
    token: fcmTokenSchema,
  })
  .strict();

export const preferencesBodySchema = z
  .object({
    enabled: z.boolean(),
  })
  .strict();
