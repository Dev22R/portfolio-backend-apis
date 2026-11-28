import { config as loadDotenv } from 'dotenv';
import mongoose from 'mongoose';
import { z } from 'zod';
import { AdminUserModel } from '../modules/auth/auth.model.js';
import { hashPassword } from '../utils/hash.js';

loadDotenv();

const seedEnvSchema = z.object({
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),
  ADMIN_EMAIL: z.string().trim().toLowerCase().email('ADMIN_EMAIL must be a valid email'),
  ADMIN_PASSWORD: z
    .string()
    .min(12, 'ADMIN_PASSWORD must be at least 12 characters long')
    .max(128, 'ADMIN_PASSWORD must be at most 128 characters long'),
});

/**
 * Seeds or updates the single admin user from environment variables.
 * @returns {Promise<void>}
 */
async function seedAdmin() {
  const parsed = seedEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `  - ${i.path.join('.') || 'env'}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid seed configuration:\n${details}`);
  }

  const { MONGODB_URI, ADMIN_EMAIL, ADMIN_PASSWORD } = parsed.data;

  mongoose.set('strictQuery', true);
  await mongoose.connect(MONGODB_URI, {
    serverSelectionTimeoutMS: 10_000,
  });

  try {
    const passwordHash = await hashPassword(ADMIN_PASSWORD);

    await AdminUserModel.findOneAndUpdate(
      { email: ADMIN_EMAIL },
      {
        $set: {
          email: ADMIN_EMAIL,
          passwordHash,
          failedLoginAttempts: 0,
          lockUntil: null,
        },
        $inc: { tokenVersion: 1 },
      },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true },
    );

    console.log(`Admin user seeded successfully (${ADMIN_EMAIL}).`);
  } finally {
    await mongoose.disconnect();
  }
}

seedAdmin().catch((err) => {
  console.error('Failed to seed admin:', err instanceof Error ? err.message : err);
  process.exit(1);
});
