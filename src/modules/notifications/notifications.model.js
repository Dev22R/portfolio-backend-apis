import mongoose, { Schema } from 'mongoose';

const DEVICE_INACTIVITY_TTL_SECONDS = 60 * 24 * 60 * 60; // 60 days

const adminDeviceSchema = new Schema(
  {
    adminId: {
      type: Schema.Types.ObjectId,
      ref: 'AdminUser',
      required: true,
    },
    fcmToken: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    platform: {
      type: String,
      default: 'web',
      trim: true,
      maxlength: 64,
    },
    browser: {
      type: String,
      default: 'Unknown',
      trim: true,
      maxlength: 64,
    },
    os: {
      type: String,
      default: 'Unknown',
      trim: true,
      maxlength: 64,
    },
    deviceLabel: {
      type: String,
      default: 'Browser',
      trim: true,
      maxlength: 100,
    },
    lastUsedAt: {
      type: Date,
      default: Date.now,
      required: true,
    },
    lastSuccessAt: {
      type: Date,
      default: null,
    },
    failureCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    isActive: {
      type: Boolean,
      default: true,
      required: true,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

adminDeviceSchema.index({ adminId: 1, isActive: 1 });
// Automatically remove FCM tokens inactive for 60+ days
adminDeviceSchema.index({ lastUsedAt: 1 }, { expireAfterSeconds: DEVICE_INACTIVITY_TTL_SECONDS });

export const AdminDeviceModel = mongoose.model('AdminDevice', adminDeviceSchema);
