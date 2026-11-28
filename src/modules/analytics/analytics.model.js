import mongoose, { Schema } from 'mongoose';

const ipHistorySchema = new Schema(
  {
    ipHash: { type: String, required: true },
    ip: { type: String, default: null },
    lastSeen: { type: Date, required: true },
  },
  { _id: false },
);

const visitorSchema = new Schema(
  {
    visitorId: { type: String, required: true, unique: true },
    firstSeen: { type: Date, required: true },
    lastSeen: { type: Date, required: true },
    ip: { type: String, default: null },
    ipHash: { type: String, required: true },
    country: { type: String, default: 'Unknown' },
    region: { type: String, default: 'Unknown' },
    city: { type: String, default: 'Unknown' },
    deviceType: {
      type: String,
      enum: ['mobile', 'tablet', 'desktop', 'unknown'],
      default: 'unknown',
    },
    browser: { type: String, default: 'Unknown' },
    os: { type: String, default: 'Unknown' },
    totalSessions: { type: Number, default: 0, min: 0 },
    totalPageviews: { type: Number, default: 0, min: 0 },
    isBot: { type: Boolean, default: false },
    ipHistory: { type: [ipHistorySchema], default: [] },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

visitorSchema.index({ lastSeen: -1 });
visitorSchema.index({ ipHash: 1 });
visitorSchema.index({ country: 1, lastSeen: -1 });
visitorSchema.index({ deviceType: 1, lastSeen: -1 });
visitorSchema.index({ browser: 1, lastSeen: -1 });
visitorSchema.index({ isBot: 1, lastSeen: -1 });

const sessionSchema = new Schema(
  {
    sessionId: { type: String, required: true, unique: true },
    visitorId: { type: String, required: true },
    startedAt: { type: Date, required: true },
    lastActivityAt: { type: Date, required: true },
    endedAt: { type: Date, default: null },
    entryPage: { type: String, default: '/' },
    exitPage: { type: String, default: '/' },
    pageCount: { type: Number, default: 0, min: 0 },
    durationSeconds: { type: Number, default: 0, min: 0 },
    referrer: { type: String, default: '' },
    utmSource: { type: String, default: '' },
    utmMedium: { type: String, default: '' },
    utmCampaign: { type: String, default: '' },
    ip: { type: String, default: null },
    ipHash: { type: String, required: true },
    userAgent: { type: String, default: '' },
    deviceType: {
      type: String,
      enum: ['mobile', 'tablet', 'desktop', 'unknown'],
      default: 'unknown',
    },
    browser: { type: String, default: 'Unknown' },
    browserVersion: { type: String, default: '' },
    os: { type: String, default: 'Unknown' },
    osVersion: { type: String, default: '' },
    country: { type: String, default: 'Unknown' },
    region: { type: String, default: 'Unknown' },
    city: { type: String, default: 'Unknown' },
    latitude: { type: Number, default: null },
    longitude: { type: Number, default: null },
    ipType: {
      type: String,
      enum: ['IPv4', 'IPv6', 'private', 'localhost', 'unknown'],
      default: 'unknown',
    },
    isBot: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

sessionSchema.index({ visitorId: 1, startedAt: -1 });
sessionSchema.index({ lastActivityAt: -1 });
sessionSchema.index({ startedAt: -1 });
sessionSchema.index({ isBot: 1, startedAt: -1 });
sessionSchema.index({ country: 1, startedAt: -1 });

const pageViewSchema = new Schema(
  {
    sessionId: { type: String, required: true },
    visitorId: { type: String, required: true },
    path: { type: String, required: true },
    title: { type: String, default: '' },
    referrer: { type: String, default: '' },
    timestamp: { type: Date, required: true, default: Date.now },
    durationSeconds: { type: Number, default: 0, min: 0 },
    ip: { type: String, default: null },
    ipHash: { type: String, required: true },
    isBot: { type: Boolean, default: false },
    isAnonymous: { type: Boolean, default: false },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

pageViewSchema.index({ createdAt: -1 });
pageViewSchema.index({ path: 1, timestamp: -1 });
pageViewSchema.index({ visitorId: 1, timestamp: -1 });
pageViewSchema.index({ sessionId: 1, timestamp: 1 });
pageViewSchema.index({ isBot: 1, timestamp: -1 });

const dailyStatsSchema = new Schema(
  {
    date: { type: String, required: true, unique: true }, // YYYY-MM-DD (UTC)
    totalPageviews: { type: Number, default: 0, min: 0 },
    botPageviews: { type: Number, default: 0, min: 0 },
    sessionsCount: { type: Number, default: 0, min: 0 },
    totalDurationSeconds: { type: Number, default: 0, min: 0 },
  },
  {
    timestamps: true,
    versionKey: false,
  },
);

let ttlConfigured = false;

/**
 * Configures TTL indexes on raw PageView documents so raw data expires after RETENTION_DAYS.
 * @param {number} retentionDays - Number of days to retain raw pageviews.
 * @returns {void}
 */
export function configureAnalyticsTtlIndexes(retentionDays) {
  if (ttlConfigured || retentionDays <= 0) {
    return;
  }
  const expireAfterSeconds = retentionDays * 24 * 60 * 60;
  pageViewSchema.index({ timestamp: 1 }, { expireAfterSeconds });
  ttlConfigured = true;
}

export const VisitorModel = mongoose.model('Visitor', visitorSchema);
export const SessionModel = mongoose.model('Session', sessionSchema);
export const PageViewModel = mongoose.model('PageView', pageViewSchema);
export const DailyStatsModel = mongoose.model('DailyStats', dailyStatsSchema);
