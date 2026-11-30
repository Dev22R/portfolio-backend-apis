import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

if (process.env.NODE_ENV !== 'test') {
  loadDotenv({ quiet: true });
}

const PLACEHOLDER_PATTERNS = [
  'changeme',
  'secret',
  'your-secret-here',
  'replace-with-',
  'your-email@gmail.com',
  'your-gmail-app-password',
];

/**
 * Checks if a value looks like an unreplaced placeholder string.
 * @param {string} val
 * @returns {boolean}
 */
function looksLikePlaceholder(val) {
  const lower = val.trim().toLowerCase();
  return PLACEHOLDER_PATTERNS.some((p) => lower === p || lower.includes(p));
}

const booleanString = z.union([z.boolean(), z.string()]).transform((val) => {
  if (typeof val === 'boolean') return val;
  const normalized = val.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0' || normalized === '') return false;
  throw new Error(`Invalid boolean string: "${val}"`);
});

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    HOST: z.string().min(1).default('0.0.0.0'),
    SITE_URL: z.string().url().default('http://localhost:3000'),
    TRUST_PROXY: z.coerce.number().int().min(0).default(1),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).optional(),
    SWAGGER_ENABLED: booleanString.optional(),

    MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
    CONTACT_MESSAGE_TTL_DAYS: z.coerce.number().int().min(0).default(0),

    CORS_ORIGINS: z.string().min(1, 'CORS_ORIGINS is required'),

    JWT_ACCESS_SECRET: z
      .string()
      .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters long'),
    JWT_REFRESH_SECRET: z
      .string()
      .min(32, 'JWT_REFRESH_SECRET must be at least 32 characters long'),
    JWT_ACCESS_TTL_SECONDS: z.coerce.number().int().min(60).max(86400).default(900),
    JWT_REFRESH_TTL_SECONDS: z.coerce.number().int().min(300).max(2_592_000).default(604_800),
    COOKIE_SECRET: z.string().min(32, 'COOKIE_SECRET must be at least 32 characters long'),
    IP_HASH_SALT: z.string().min(32, 'IP_HASH_SALT must be at least 32 characters long'),

    COOKIE_DOMAIN: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).default('lax'),

    BREVO_API_KEY: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    SMTP_HOST: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: booleanString.default(false),
    SMTP_USER: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    SMTP_PASS: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    MAIL_FROM: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    AUTO_REPLY_ENABLED: booleanString.default(true),
    OTP_SECRET: z.string().min(32, 'OTP_SECRET must be at least 32 characters long'),
    OTP_EXPIRY_MINUTES: z.coerce.number().int().min(5).max(15).default(10),
    ADMIN_EMAIL: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim().toLowerCase() : undefined))
      .refine((v) => !v || z.string().email().safeParse(v).success, 'ADMIN_EMAIL must be a valid email'),
    BREVO_WEBHOOK_SECRET: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined))
      .refine(
        (v) => !v || v.length >= 32,
        'BREVO_WEBHOOK_SECRET must be at least 32 characters long',
      ),
    WEBHOOK_IP_ALLOWLIST: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    EMAIL_LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),

    RATE_LIMIT_GLOBAL_MAX: z.coerce.number().int().positive().default(100),
    RATE_LIMIT_GLOBAL_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    RATE_LIMIT_CONTACT_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_CONTACT_WINDOW_MS: z.coerce.number().int().positive().default(3_600_000),
    RATE_LIMIT_LOGIN_MAX: z.coerce.number().int().positive().default(5),
    RATE_LIMIT_LOGIN_WINDOW_MS: z.coerce.number().int().positive().default(900_000),
    RATE_LIMIT_STATUS_MAX: z.coerce.number().int().positive().default(300),
    RATE_LIMIT_STATUS_WINDOW_MS: z.coerce.number().int().positive().default(900_000),

    REDIS_URL: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

    // Analytics & Visitor Tracking
    TRACK_BOTS: booleanString.default(false),
    STORE_RAW_IP: booleanString.default(true),
    RESPECT_DNT: booleanString.default(true),
    TRACKING_REQUIRES_CONSENT: booleanString.default(false),
    RETENTION_DAYS: z.coerce.number().int().min(1).max(3650).default(90),
    TRACK_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    TRACK_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
    TRACK_SESSION_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),
    TRACK_SESSION_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(600_000),
    GEOIP_DB_PATH: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),

    // Firebase Cloud Messaging (Web Push)
    PUSH_ENABLED: booleanString.default(false),
    FIREBASE_SERVICE_ACCOUNT_JSON: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    FIREBASE_PROJECT_ID: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    FIREBASE_CLIENT_EMAIL: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    FIREBASE_PRIVATE_KEY: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    FIREBASE_VAPID_PUBLIC_KEY: z
      .string()
      .optional()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : undefined)),
    ADMIN_PANEL_URL: z.string().url().default('http://localhost:5173'),
    PUSH_COLLAPSE_SECONDS: z.coerce.number().int().min(0).max(3600).default(10),
    PUSH_INCLUDE_PREVIEW: booleanString.default(true),
    PUSH_MESSAGE_ACTION_MODE: z.enum(['visible', 'silent', 'off']).default('visible'),
  })
  .superRefine((data, ctx) => {
    const origins = data.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean);

    if (origins.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must contain at least one origin',
      });
    }

    if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['JWT_REFRESH_SECRET'],
        message: 'JWT_REFRESH_SECRET must be different from JWT_ACCESS_SECRET',
      });
    }

    if (data.PUSH_ENABLED) {
      const hasJson = Boolean(data.FIREBASE_SERVICE_ACCOUNT_JSON);
      const hasParts = Boolean(
        data.FIREBASE_PROJECT_ID && data.FIREBASE_CLIENT_EMAIL && data.FIREBASE_PRIVATE_KEY,
      );
      if (!hasJson && !hasParts) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['FIREBASE_SERVICE_ACCOUNT_JSON'],
          message:
            'When PUSH_ENABLED=true, provide FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY',
        });
      }
    }

    if (data.NODE_ENV === 'production') {
      if (origins.includes('*')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: 'Wildcard "*" is not allowed in CORS_ORIGINS in production',
        });
      }

      if (origins.some((o) => o.includes('localhost') || o.includes('127.0.0.1'))) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['CORS_ORIGINS'],
          message: 'localhost/127.0.0.1 origins are not allowed in CORS_ORIGINS in production',
        });
      }

      if (data.SITE_URL.includes('localhost') || data.SITE_URL.includes('127.0.0.1')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['SITE_URL'],
          message: 'SITE_URL must be set to a production URL (not localhost)',
        });
      }

      if (data.ADMIN_PANEL_URL.includes('localhost') || data.ADMIN_PANEL_URL.includes('127.0.0.1')) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['ADMIN_PANEL_URL'],
          message: 'ADMIN_PANEL_URL must be set to a production URL (not localhost)',
        });
      }

      /** @type {Array<'JWT_ACCESS_SECRET' | 'JWT_REFRESH_SECRET' | 'COOKIE_SECRET' | 'IP_HASH_SALT' | 'OTP_SECRET'>} */
      const secretKeys = [
        'JWT_ACCESS_SECRET',
        'JWT_REFRESH_SECRET',
        'COOKIE_SECRET',
        'IP_HASH_SALT',
        'OTP_SECRET',
      ];
      for (const key of secretKeys) {
        if (looksLikePlaceholder(data[key])) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [key],
            message: `${key} cannot use a placeholder value in production`,
          });
        }
      }

      const smtpFields = /** @type {const} */ (['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS']);
      const someMailSet =
        Boolean(data.BREVO_API_KEY) ||
        Boolean(data.MAIL_FROM) ||
        smtpFields.some((k) => Boolean(data[k]));

      if (data.AUTO_REPLY_ENABLED || someMailSet) {
        if (!data.MAIL_FROM) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['MAIL_FROM'],
            message: 'MAIL_FROM is required in production when mail is enabled',
          });
        } else if (looksLikePlaceholder(data.MAIL_FROM)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['MAIL_FROM'],
            message: 'MAIL_FROM cannot use a placeholder value in production',
          });
        }

        if (data.BREVO_API_KEY) {
          if (looksLikePlaceholder(data.BREVO_API_KEY)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ['BREVO_API_KEY'],
              message: 'BREVO_API_KEY cannot use a placeholder value in production',
            });
          }
        } else {
          for (const key of smtpFields) {
            if (!data[key]) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `${key} is required in production when BREVO_API_KEY is not set`,
              });
            } else if (looksLikePlaceholder(data[key])) {
              ctx.addIssue({
                code: z.ZodIssueCode.custom,
                path: [key],
                message: `${key} cannot use a placeholder value in production`,
              });
            }
          }
        }

        if (!data.BREVO_WEBHOOK_SECRET) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['BREVO_WEBHOOK_SECRET'],
            message: 'BREVO_WEBHOOK_SECRET is required in production when mail is enabled',
          });
        } else if (looksLikePlaceholder(data.BREVO_WEBHOOK_SECRET)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['BREVO_WEBHOOK_SECRET'],
            message: 'BREVO_WEBHOOK_SECRET cannot use a placeholder value in production',
          });
        }
      }
    }
  });

/** @typedef {z.infer<typeof envSchema> & { corsOriginsList: string[], effectiveLogLevel: string, swaggerEnabled: boolean, isMailConfigured: boolean }} Env */

/** @type {Env | null} */
let cachedEnv = null;

/**
 * Validates and parses environment variables using Zod.
 * @param {NodeJS.ProcessEnv} [rawEnv=process.env] - Raw environment object.
 * @returns {Env} Validated environment configuration.
 * @throws {Error} When required environment variables are missing or invalid.
 */
export function loadEnv(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${formatted}`);
  }

  const corsOriginsList = parsed.data.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  const effectiveLogLevel =
    parsed.data.LOG_LEVEL ?? (parsed.data.NODE_ENV === 'production' ? 'info' : 'debug');

  const swaggerEnabled =
    parsed.data.NODE_ENV === 'production' ? false : (parsed.data.SWAGGER_ENABLED ?? true);

  const isMailConfigured = Boolean(
    parsed.data.MAIL_FROM &&
      (parsed.data.BREVO_API_KEY ||
        (parsed.data.SMTP_HOST && parsed.data.SMTP_USER && parsed.data.SMTP_PASS)),
  );

  return {
    ...parsed.data,
    corsOriginsList,
    effectiveLogLevel,
    swaggerEnabled,
    isMailConfigured,
  };
}

/**
 * Returns the cached validated environment configuration.
 * @returns {Env} Validated environment configuration.
 * @throws {Error} When environment validation fails.
 */
export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = loadEnv();
  }
  return cachedEnv;
}

/**
 * Clears the cached environment configuration (primarily for tests).
 * @returns {void}
 */
export function resetEnvCache() {
  cachedEnv = null;
}
