import mongoose, { Schema } from 'mongoose';

const contactMessageSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      trim: true,
      lowercase: true,
      maxlength: 254,
    },
    subject: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    message: {
      type: String,
      required: true,
      trim: true,
      maxlength: 2000,
    },
    status: {
      type: String,
      enum: ['new', 'read', 'archived'],
      default: 'new',
      required: true,
    },
    readAt: {
      type: Date,
      default: null,
    },
    ipHash: {
      type: String,
      required: true,
    },
    userAgent: {
      type: String,
      default: 'unknown',
      maxlength: 512,
    },
    confirmationEmail: {
      type: String,
      enum: ['pending', 'sent', 'failed', 'skipped'],
      default: 'pending',
      required: true,
    },
    pushNotification: {
      type: String,
      enum: ['pending', 'sent', 'failed', 'skipped'],
      default: 'pending',
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

contactMessageSchema.index({ createdAt: -1 });
contactMessageSchema.index({ status: 1, createdAt: -1 });
contactMessageSchema.index({ email: 1, confirmationEmail: 1, createdAt: -1 });
contactMessageSchema.index({ name: 'text', email: 'text', subject: 'text' });

/**
 * Configures an optional TTL index on `createdAt` to auto-delete old contact messages.
 * @param {number} ttlDays - Retention period in days (0 disables TTL).
 * @returns {void}
 */
export function configureContactTtlIndex(ttlDays) {
  if (ttlDays > 0) {
    contactMessageSchema.index(
      { createdAt: 1 },
      { expireAfterSeconds: ttlDays * 24 * 60 * 60 },
    );
  }
}

export const ContactMessageModel = mongoose.model('ContactMessage', contactMessageSchema);
