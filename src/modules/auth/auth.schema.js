import { z } from 'zod';

export const loginBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid credentials').max(254),
    password: z.string().min(1, 'Password is required').max(128),
  })
  .strict();

export const adminProfileSchema = z.object({
  id: z.string(),
  email: z.string().email(),
});

export const loginResponseSchema = z.object({
  success: z.literal(true),
  admin: adminProfileSchema,
});

export const meResponseSchema = z.object({
  admin: adminProfileSchema,
});

export const basicSuccessResponseSchema = z.object({
  success: z.literal(true),
  message: z.string(),
});

export const forgotPasswordBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid email address').max(254),
  })
  .strict();

export const resetPasswordBodySchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Invalid email address').max(254),
    otp: z.string().trim().regex(/^\d{6}$/, 'Invalid or expired code.'),
    newPassword: z
      .string()
      .min(12, 'Password must be at least 12 characters long')
      .max(128, 'Password must be at most 128 characters long'),
  })
  .strict();
