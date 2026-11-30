import mongoose, { Schema } from 'mongoose';

const emailEventSchema = new Schema(
  {
    event: { type: String, required: true, trim: true, maxlength: 64 },
    occurredAt: { type: Date, required: true },
    reason: { type: String, default: '', trim: true, maxlength: 300 },
    receivedAt: { type: Date, default: Date.now, required: true },
  },
  { _id: false },
);

const emailLogSchema = new Schema(
  {
    type: {
      type: String,
      enum: ['contact_confirmation', 'admin_otp'],
      required: true,
    },
    toEmail: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    toName: {
      type: String,
      default: '',
      trim: true,
      maxlength: 120,
    },
    subject: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200,
    },
    status: {
      type: String,
      enum: [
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
      ],
      default: 'queued',
      required: true,
    },
    providerMessageId: {
      type: String,
      default: null,
      trim: true,
      maxlength: 300,
    },
    providerTag: {
      type: String,
      required: true,
      trim: true,
      maxlength: 100,
    },
    smtpResponse: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    errorMessage: {
      type: String,
      default: '',
      trim: true,
      maxlength: 300,
    },
    relatedContactMessageId: {
      type: Schema.Types.ObjectId,
      ref: 'ContactMessage',
      default: null,
    },
    events: {
      type: [emailEventSchema],
      default: [],
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

emailLogSchema.index({ createdAt: -1 });
emailLogSchema.index({ toEmail: 1, createdAt: -1 });
emailLogSchema.index({ status: 1, createdAt: -1 });
emailLogSchema.index({ type: 1, createdAt: -1 });
emailLogSchema.index({ providerMessageId: 1 });
emailLogSchema.index({ providerTag: 1 }, { unique: true });
emailLogSchema.index({ relatedContactMessageId: 1 });

let emailLogTtlConfigured = false;

/**
 * Configures the TTL index on `EmailLog.createdAt` for automatic log expiration.
 * @param {number} retentionDays - Number of days to retain email logs.
 * @returns {void}
 */
export function configureEmailLogTtlIndex(retentionDays) {
  if (emailLogTtlConfigured || retentionDays <= 0) {
    return;
  }
  emailLogSchema.index(
    { createdAt: 1 },
    { expireAfterSeconds: retentionDays * 24 * 60 * 60 },
  );
  emailLogTtlConfigured = true;
}

const suppressedEmailSchema = new Schema(
  {
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
    },
    reason: {
      type: String,
      enum: ['hard_bounce', 'blocked', 'spam', 'invalid'],
      required: true,
    },
    sourceEvent: {
      type: String,
      default: '',
      trim: true,
      maxlength: 64,
    },
    suppressedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const EmailLogModel = mongoose.model('EmailLog', emailLogSchema);
export const SuppressedEmailModel = mongoose.model('SuppressedEmail', suppressedEmailSchema);
