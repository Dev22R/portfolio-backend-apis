import mongoose, { Schema } from 'mongoose';
import { DEFAULT_STATUS } from '../../config/constants.js';

const siteStatusSchema = new Schema(
  {
    singletonKey: {
      type: String,
      required: true,
      unique: true,
      default: 'site_status',
      immutable: true,
    },
    currentCompany: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
      default: DEFAULT_STATUS.currentCompany,
    },
    currentRole: {
      type: String,
      required: true,
      trim: true,
      maxlength: 120,
      default: DEFAULT_STATUS.currentRole,
    },
    openToWork: {
      type: Boolean,
      required: true,
      default: DEFAULT_STATUS.openToWork,
    },
    openToWorkText: {
      type: String,
      required: true,
      trim: true,
      maxlength: 300,
      default: DEFAULT_STATUS.openToWorkText,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

export const SiteStatusModel = mongoose.model('SiteStatus', siteStatusSchema);
